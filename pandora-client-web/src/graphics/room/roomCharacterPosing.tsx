import type { Immutable } from 'immer';
import { throttle } from 'lodash-es';
import { ArmFingersSchema, ArmPoseSchema, ArmRotationSchema, Assert, CharacterSize, EMPTY_ARRAY, MergePartialAppearancePoses, NormalizeCenteredDegrees, RAD_TO_DEG, Vector2, Vector2GetAngle, type AppearanceAction, type AssetFrameworkCharacterState, type BoneDefinition, type CenteredDegrees, type InversePosingHandle, type PartialAppearancePose, type RoomProjectionResolver } from 'pandora-common';
import * as PIXI from 'pixi.js';
import { ReactElement, useCallback, useMemo, useRef, useState } from 'react';
import { useAssetManager } from '../../assets/assetManager.tsx';
import { GraphicsManagerInstance } from '../../assets/graphicsManager.ts';
import { useEvent } from '../../common/useEvent.ts';
import { Color } from '../../components/common/colorInput/colorInput.tsx';
import { THEME_FONT, useInterfaceAccentColorPacked } from '../../components/gameContext/interfaceSettingsProvider.tsx';
import { useWardrobeExecuteCallback } from '../../components/wardrobe/wardrobeActionContext.tsx';
import { LIVE_UPDATE_THROTTLE } from '../../config/Environment.ts';
import { useObservable } from '../../observable.ts';
import { useAccountSettings } from '../../services/accountLogic/accountManagerHooks.ts';
import { useRoomScreenContext } from '../../ui/screens/room/roomContext.tsx';
import { useCanMoveCharacter, useCanPoseCharacter, useCanRotateCharacter } from '../../ui/screens/room/roomPermissionChecks.tsx';
import { useCharacterPoseEvaluator } from '../appearanceConditionEvaluator.ts';
import { Container } from '../baseComponents/container.ts';
import { Graphics } from '../baseComponents/graphics.ts';
import { Text } from '../baseComponents/text.ts';
import type { PointLike } from '../common/point.ts';
import { TransitionedContainer } from '../common/transitions/transitionedContainer.ts';
import { useGraphicsSmoothMovementEnabled } from '../graphicsSettings.tsx';
import { MovementHelperGraphics, PosingStateHelperGraphics } from '../movementHelper.tsx';
import { useTickerRef } from '../reconciler/tick.ts';
import { FindInverseKinematicOptimum } from '../utility/inverseKinematics.ts';
import { CHARACTER_WAIT_DRAG_THRESHOLD, type RoomCharacterInteractiveProps } from './roomCharacter.tsx';
import { useRoomCharacterPosition } from './roomCharacterPosition.ts';

/** Wheel delta (in pixels) required to trigger a single step. One notch on a typical mouse is ~100. */
const WHEEL_STEP_THRESHOLD = 80;
const TURN_AROUND_RADIUS = { small: 20, big: 32 } as const;
const TURN_AROUND_OFFSET_Y = 15;
const HAND_BUTTON_RADIUS = 25;
const MOVE_HANDLE_RADIUS = 50;
/** Spacing between neighboring buttons */
const LAYOUT_GAP = 15;

function BlockedHint({ position, text }: {
	position: Readonly<PointLike>;
	text: string;
}): ReactElement {
	const style = useMemo(() => new PIXI.TextStyle({
		fontFamily: THEME_FONT.slice(),
		fontSize: 28,
		fill: 0xffaaaa,
		align: 'center',
		stroke: { color: 0x000000, width: 4 },
	}), []);

	return (
		<Text
			position={ position }
			anchor={ { x: 0.5, y: 0.5 } }
			style={ style }
			text={ text }
		/>
	);
}

export function RoomCharacterMovePoseTool({
	character,
	characterState,
	projectionResolver,
}: RoomCharacterInteractiveProps): ReactElement | null {
	const assetManager = useAssetManager();
	const bones = useMemo(() => assetManager.getAllBones(), [assetManager]);
	const graphicsManager = useObservable(GraphicsManagerInstance);
	const { setRoomSceneMode } = useRoomScreenContext();
	const [execute] = useWardrobeExecuteCallback({ allowMultipleSimultaneousExecutions: true });

	const { interfacePosingStyle } = useAccountSettings();
	const smoothMovementEnabled = useGraphicsSmoothMovementEnabled();

	const outerTickerRef = useTickerRef();
	const innerTickerRef = useTickerRef();

	const canMoveCharacter = useCanMoveCharacter(character);
	const canRotateCharacter = useCanRotateCharacter(character);
	const canPoseCharacter = useCanPoseCharacter(character);

	const followingBlocked = characterState.position.following != null && characterState.position.following.followType !== 'leash';
	const movingDisabled = canMoveCharacter === 'forbidden' || followingBlocked;
	const rotationDisabled = canRotateCharacter === 'forbidden';
	const posingDisabled = canPoseCharacter === 'forbidden';

	const {
		position,
		yOffsetExtra,
		scale,
		pivot,
		rotationAngle,
	} = useRoomCharacterPosition(characterState, projectionResolver);
	const backView = characterState.actualPose.view === 'back';
	const scaleX = backView ? -1 : 1;
	// Turn-around button is the anchor
	const turnAroundY = pivot.y + TURN_AROUND_OFFSET_Y;
	// Hand buttons: top edge aligned with the top edge of the turn-around button
	const handButtonY = turnAroundY - TURN_AROUND_RADIUS.small + HAND_BUTTON_RADIUS;
	// Y-offset handle sits in the column of the right hand button (and the left one mirrors it).
	// Its distance from the center leaves a gap next to the position handle.
	const sideX = 2 * MOVE_HANDLE_RADIUS + LAYOUT_GAP;
	// Both movement handles sit directly below the hand buttons
	const moveHandlesY = handButtonY + HAND_BUTTON_RADIUS + LAYOUT_GAP + MOVE_HANDLE_RADIUS;
	// Distance of the movement handles from the character's anchor, for the drag maths
	const moveHandlesLocalY = moveHandlesY - pivot.y;

	//#region Updates

	const moveDirect = useCallback((params: Omit<AppearanceAction<'moveCharacter2'>, 'type' | 'target'>) => {
		execute({
			...params,
			type: 'moveCharacter2',
			target: character.actionSelector,
		});
	}, [character, execute]);

	// Pose updates from different sources (dragging bones, wheel stepping, buttons) are merged while waiting for the throttle,
	// so a later update never replaces a still-pending update of a different field.
	const pendingMove = useRef<Omit<AppearanceAction<'moveCharacter2'>, 'type' | 'target'> | null>(null);
	const flushMove = useEvent(() => {
		const pose = pendingMove.current;
		pendingMove.current = null;
		if (pose != null) {
			moveDirect(pose);
		}
	});
	const flushMoveThrottled = useMemo(() => throttle(flushMove, LIVE_UPDATE_THROTTLE), [flushMove]);

	//#endregion

	//#region Movement

	const queuePositionUpdate = useCallback((newX: number, newY: number, newYOffset: number) => {
		if (movingDisabled)
			return;

		[newX, newY, newYOffset] = projectionResolver.fixupPosition([newX, newY, newYOffset]);

		pendingMove.current = {
			...(pendingMove.current ?? {}),
			x: newX,
			y: newY,
			yOffset: newYOffset,
		};
		flushMoveThrottled();
	}, [movingDisabled, projectionResolver, flushMoveThrottled]);

	const queueRotationUpdate = useCallback((newRotation: CenteredDegrees) => {
		if (rotationDisabled)
			return;

		pendingMove.current = {
			...(pendingMove.current ?? {}),
			rotation: newRotation,
		};
		flushMoveThrottled();
	}, [rotationDisabled, flushMoveThrottled]);

	const moveHitArea = useMemo(() => new PIXI.Rectangle(-MOVE_HANDLE_RADIUS, -MOVE_HANDLE_RADIUS, 2 * MOVE_HANDLE_RADIUS, 2 * MOVE_HANDLE_RADIUS), []);

	const dragging = useRef<PIXI.Point | null>(null);
	/** Time at which user pressed button/touched */
	const pointerDown = useRef<number | null>(null);
	const pointerDownTarget = useRef<'pos' | 'offset' | null>(null);

	const [heldPos, setHeldPos] = useState(false);
	const [hoverPos, setHoverPos] = useState(false);
	const [heldOffset, setHeldOffset] = useState(false);
	const [hoverOffset, setHoverOffset] = useState(false);

	const onDragStart = useCallback((event: PIXI.FederatedPointerEvent) => {
		if (dragging.current || !event.currentTarget.parent?.parent)
			return;
		dragging.current = event.getLocalPosition<PIXI.Point>(event.currentTarget.parent.parent);
	}, []);

	const onDragMove = useEvent((event: PIXI.FederatedPointerEvent) => {
		if (movingDisabled || !dragging.current || !event.currentTarget.parent?.parent)
			return;

		if (pointerDownTarget.current === 'pos') {
			const dragPointerEnd = event.getLocalPosition<PIXI.Point>(event.currentTarget.parent.parent);

			const [newX, newY] = projectionResolver.inverseGivenZ(dragPointerEnd.x, dragPointerEnd.y - moveHandlesLocalY * scale, 0);

			// We force y to be at least 1. This allows for creation of rooms where there are room items always in front of the character.
			queuePositionUpdate(newX, Math.max(newY, 1), yOffsetExtra);
		} else if (pointerDownTarget.current === 'offset') {
			const dragPointerEnd = event.getLocalPosition<PIXI.Point>(event.currentTarget.parent);

			const newYOffset = moveHandlesY - dragPointerEnd.y;

			queuePositionUpdate(characterState.position.position[0], characterState.position.position[1], newYOffset);
		}
	});

	const onPointerDownPos = useCallback((event: PIXI.FederatedPointerEvent) => {
		event.stopPropagation();
		setHeldPos(true);
		pointerDown.current = Date.now();
		pointerDownTarget.current = 'pos';
	}, []);
	const onPointerDownOffset = useCallback((event: PIXI.FederatedPointerEvent) => {
		event.stopPropagation();
		setHeldOffset(true);
		pointerDown.current = Date.now();
		pointerDownTarget.current = 'offset';
	}, []);

	const onPointerUp = useEvent((_event: PIXI.FederatedPointerEvent) => {
		dragging.current = null;
		if (
			pointerDown.current !== null &&
			pointerDownTarget.current != null &&
			Date.now() < pointerDown.current + CHARACTER_WAIT_DRAG_THRESHOLD
		) {
			if (pointerDownTarget.current === 'pos') {
				// Short click on the position handle ends the mode (works even if moving is blocked)
				setRoomSceneMode({ mode: 'normal' });
			} else if (pointerDownTarget.current === 'offset' && !movingDisabled) {
				queuePositionUpdate(characterState.position.position[0], characterState.position.position[1], 0);
			}
		}
		pointerDown.current = null;
		pointerDownTarget.current = null;
		setHeldPos(false);
		setHeldOffset(false);
	});

	const onPointerMove = useCallback((event: PIXI.FederatedPointerEvent) => {
		if (pointerDown.current !== null) {
			event.stopPropagation();
		}
		if (dragging.current) {
			onDragMove(event);
		} else if (
			pointerDown.current !== null &&
			pointerDownTarget.current != null &&
			Date.now() >= pointerDown.current + CHARACTER_WAIT_DRAG_THRESHOLD
		) {
			onDragStart(event);
		}
	}, [onDragMove, onDragStart]);

	//#endregion

	//#region Posing

	const queuePoseUpdate = useCallback((poseChange: PartialAppearancePose) => {
		// Never dispatch pose actions while posing is blocked
		if (posingDisabled)
			return;

		pendingMove.current = {
			...(pendingMove.current ?? {}),
			pose: pendingMove.current?.pose != null ? MergePartialAppearancePoses(pendingMove.current.pose, poseChange) : poseChange,
		};
		flushMoveThrottled();
	}, [posingDisabled, flushMoveThrottled]);

	const stepLeftArmPosition = useCycleStepper(
		ArmPoseSchema.options,
		characterState.requestedPose.leftArm.position,
		useCallback((armPosition) => queuePoseUpdate({ leftArm: { position: armPosition } }), [queuePoseUpdate]),
	);
	const stepRightArmPosition = useCycleStepper(
		ArmPoseSchema.options,
		characterState.requestedPose.rightArm.position,
		useCallback((armPosition) => queuePoseUpdate({ rightArm: { position: armPosition } }), [queuePoseUpdate]),
	);

	//#endregion

	const duration = smoothMovementEnabled ? LIVE_UPDATE_THROTTLE : 0;
	const poseWrapperProps = {
		alpha: posingDisabled ? 0.35 : 1,
		eventMode: posingDisabled ? 'none' : 'passive',
	} as const;
	const rotationWrapperProps = {
		alpha: rotationDisabled ? 0.35 : 1,
		eventMode: rotationDisabled ? 'none' : 'passive',
	} as const;

	return (
		<TransitionedContainer
			position={ position }
			scale={ useMemo((): PointLike => ({ x: scale, y: scale }), [scale]) }
			pivot={ pivot }
			transitionDuration={ duration }
			tickerRef={ outerTickerRef }
		>
			{ /* Character rotation handle (outer frame) */ }
			<Container { ...rotationWrapperProps }>
				<PosingToolIKRotationHandle
					x={ pivot.x }
					y={ 650 - yOffsetExtra }
					characterState={ characterState }
					projectionResolver={ projectionResolver }
					setRotation={ queueRotationUpdate }
				/>
			</Container>

			{ /* Character frame (flipped and rotated with the character) */ }
			<TransitionedContainer
				position={ useMemo((): PointLike => ({ x: pivot.x, y: pivot.y - yOffsetExtra }), [pivot, yOffsetExtra]) }
				scale={ useMemo((): PointLike => ({ x: scaleX, y: 1 }), [scaleX]) }
				pivot={ pivot }
				angle={ rotationAngle }
				transitionDuration={ duration }
				tickerRef={ innerTickerRef }
			>
				<ExitPosingUiButton
					position={ { x: 0.5 * CharacterSize.WIDTH, y: 0.4 * CharacterSize.HEIGHT - 90 } }
					radius={ 35 }
					onClick={ useCallback(() => {
						setRoomSceneMode({ mode: 'normal' });
					}, [setRoomSceneMode]) }
				/>
				<Container { ...poseWrapperProps }>
					{ (interfacePosingStyle === 'forward' || interfacePosingStyle === 'both') ? (
						bones
							.filter((b) => b.x !== 0 && b.y !== 0)
							.map((bone) => (
								<PosingToolBone
									key={ bone.name }
									characterState={ characterState }
									definition={ bone }
									onRotate={ (newRotation) => {
										queuePoseUpdate({
											bones: {
												[bone.name]: newRotation,
											},
										});
									} }
								/>
							))
					) : null }
					{ (interfacePosingStyle === 'inverse' || interfacePosingStyle === 'both') ? (
						graphicsManager?.inversePosingHandles.map((h, i) => (
							<PosingToolIKHandle
								key={ i }
								ikHandle={ h }
								characterState={ characterState }
								setPose={ queuePoseUpdate }
								disabled={ posingDisabled }
							/>
						))
					) : null }
					<TurnAroundButton
						position={ { x: pivot.x, y: turnAroundY } }
						radiusSmall={ TURN_AROUND_RADIUS.small }
						radiusBig={ TURN_AROUND_RADIUS.big }
						onClick={ useEvent(() => {
							queuePoseUpdate({
								view: characterState.requestedPose.view === 'front' ? 'back' : 'front',
							});
						}) }
					/>
					<SwitchHandPositionButton
						position={ useMemo((): PointLike => ({ x: pivot.x + sideX, y: handButtonY }), [handButtonY, pivot, sideX]) }
						radius={ HAND_BUTTON_RADIUS }
						disabled={ posingDisabled }
						poseIndex={ ArmPoseSchema.options.indexOf(characterState.requestedPose.leftArm.position) }
						poseCount={ ArmPoseSchema.options.length }
						onClick={ () => stepLeftArmPosition(1) }
						onWheelStep={ stepLeftArmPosition }
					/>
					<SwitchHandPositionButton
						position={ useMemo((): PointLike => ({ x: pivot.x - sideX, y: handButtonY }), [handButtonY, pivot, sideX]) }
						radius={ HAND_BUTTON_RADIUS }
						disabled={ posingDisabled }
						poseIndex={ ArmPoseSchema.options.indexOf(characterState.requestedPose.rightArm.position) }
						poseCount={ ArmPoseSchema.options.length }
						onClick={ () => stepRightArmPosition(1) }
						onWheelStep={ stepRightArmPosition }
					/>
				</Container>
			</TransitionedContainer>

			{ /* Hints (outer frame, so the text is never mirrored or rotated) */ }
			{ posingDisabled ? (
				<BlockedHint
					position={ { x: 0.5 * CharacterSize.WIDTH, y: 0.4 * CharacterSize.HEIGHT - 90 - 35 - 25 - yOffsetExtra } }
					text='Posing blocked'
				/>
			) : null }
			{ movingDisabled ? (
				<BlockedHint
					position={ { x: pivot.x, y: moveHandlesY + MOVE_HANDLE_RADIUS + LAYOUT_GAP } }
					text={ followingBlocked ? 'Moving blocked (following)' : 'Moving blocked' }
				/>
			) : null }

			{ /* Movement handles (outer frame; must be direct children of this container for the drag maths) */ }
			<MovementHelperGraphics
				radius={ MOVE_HANDLE_RADIUS }
				theme={ movingDisabled ? 'disabled' : heldPos ? 'active' : hoverPos ? 'hover' : 'normal' }
				colorLeftRight={ 0xff0000 }
				colorUpDown={ 0x00ff00 }
				position={ useMemo((): PointLike => ({ x: pivot.x, y: moveHandlesY }), [moveHandlesY, pivot.x]) }
				scale={ useMemo((): PointLike => ({ x: 1, y: 0.6 }), []) }
				hitArea={ moveHitArea }
				eventMode='static'
				cursor='move'
				onpointerdown={ onPointerDownPos }
				onpointerup={ onPointerUp }
				onpointerupoutside={ onPointerUp }
				onglobalpointermove={ onPointerMove }
				onpointerenter={ useCallback(() => {
					setHoverPos(true);
				}, []) }
				onpointerleave={ useCallback(() => {
					setHoverPos(false);
				}, []) }
			/>
			<MovementHelperGraphics
				radius={ MOVE_HANDLE_RADIUS }
				theme={ movingDisabled ? 'disabled' : heldOffset ? 'active' : hoverOffset ? 'hover' : 'normal' }
				colorUpDown={ 0x0000ff }
				position={ useMemo((): PointLike => ({ x: pivot.x + sideX, y: moveHandlesY - yOffsetExtra }), [moveHandlesY, pivot, sideX, yOffsetExtra]) }
				hitArea={ moveHitArea }
				eventMode='static'
				cursor='ns-resize'
				onpointerdown={ onPointerDownOffset }
				onpointerup={ onPointerUp }
				onpointerupoutside={ onPointerUp }
				onglobalpointermove={ onPointerMove }
				onpointerenter={ useCallback(() => {
					setHoverOffset(true);
				}, []) }
				onpointerleave={ useCallback(() => {
					setHoverOffset(false);
				}, []) }
			/>
		</TransitionedContainer>
	);
}

/**
 * While `active`, converts mouse wheel movement into discrete steps (+1 / -1)
 * and swallows the wheel event so the room doesn't zoom/scroll at the same time.
 */
function useWheelStepper(active: boolean, onStep: (direction: 1 | -1) => void): ((event: PIXI.FederatedWheelEvent) => void) {
	const onStepEvent = useEvent(onStep);
	const accumulated = useRef(0);
	if (!active) {
		accumulated.current = 0;
	}

	return useCallback((event: PIXI.FederatedWheelEvent) => {
		if (!active)
			return;

		event.preventDefault();
		event.stopPropagation();

		const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 40 :
			event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? 800 :
			1;
		accumulated.current += event.deltaY * unit;

		if (Math.abs(accumulated.current) >= WHEEL_STEP_THRESHOLD) {
			onStepEvent(accumulated.current > 0 ? 1 : -1);
			accumulated.current = 0;
		}
	}, [active, onStepEvent]);
}

/**
 * Returns a `step(direction)` function that moves through `options` (wrapping around).
 * It remembers the value it just applied for a short while, because the real state only
 * updates after the throttled action has been executed and rapid steps would otherwise
 * all start from the same stale value.
 */
function useCycleStepper<T>(
	options: readonly T[],
	current: T,
	apply: (value: T) => void,
): (direction: 1 | -1) => void {
	const pending = useRef<{ value: T; expires: number; } | null>(null);

	return useCallback((direction: 1 | -1) => {
		const now = Date.now();
		const base = (pending.current != null && pending.current.expires > now) ? pending.current.value : current;
		const index = options.indexOf(base);
		const next = options[(index + direction + options.length) % options.length];

		pending.current = { value: next, expires: now + 2 * LIVE_UPDATE_THROTTLE };
		apply(next);
	}, [apply, current, options]);
}

type PosingToolIKRotationHandleProps = {
	x: number;
	y: number;
	characterState: AssetFrameworkCharacterState;
	projectionResolver: RoomProjectionResolver;
	setRotation: (newRotation: CenteredDegrees) => void;
};

/** A single inverse kinematics posing handle specially crafted for character rotation. */
function PosingToolIKRotationHandle({
	x: handleX,
	y: handleY,
	characterState,
	projectionResolver,
	setRotation,
}: PosingToolIKRotationHandleProps): ReactElement {
	const hitAreaRadius = 25;
	const hitArea = useMemo(() => new PIXI.Rectangle(-hitAreaRadius, -hitAreaRadius, 2 * hitAreaRadius, 2 * hitAreaRadius), [hitAreaRadius]);
	const graphicsRef = useRef<PIXI.Graphics>(null);

	const dragging = useRef<PIXI.Point | null>(null);
	/** Time at which user pressed button/touched */
	const pointerDown = useRef<number | null>(null);

	const [held, setHeld] = useState(false);
	const [hover, setHover] = useState(false);

	/** Set when the wheel was used during the current press, so releasing doesn't count as a click */
	const wheelUsedDuringPress = useRef(false);

	const {
		yOffsetExtra,
		pivot,
	} = useRoomCharacterPosition(characterState, projectionResolver);

	const rotationPivot = useMemo((): PointLike => ({
		x: pivot.x,
		y: pivot.y - yOffsetExtra,
	}), [yOffsetExtra, pivot]);

	const onMove = useEvent((x: number, y: number): void => {
		const ux = handleX - rotationPivot.x;
		const uy = handleY - rotationPivot.y;
		const vx = x - rotationPivot.x;
		const vy = y - rotationPivot.y;

		// Near the pivot the direction is unstable (and undefined at it), so keep the current pose
		let resultRotation;
		if (ux * ux + uy * uy < 1 || vx * vx + vy * vy < 1) {
			resultRotation = characterState.getActualCharacterRotation();
		} else {
			resultRotation = NormalizeCenteredDegrees((Math.atan2(vy, vx) - Math.atan2(uy, ux)) * RAD_TO_DEG);
			// Round it after
			resultRotation = NormalizeCenteredDegrees(Math.round(resultRotation * 10) / 10);
		}

		setRotation(NormalizeCenteredDegrees(resultRotation));
	});

	const onDragStart = useCallback((event: PIXI.FederatedPointerEvent) => {
		if (dragging.current || !graphicsRef.current?.parent) return;
		dragging.current = event.getLocalPosition<PIXI.Point>(graphicsRef.current.parent);
	}, []);

	const onDragMove = useEvent((event: PIXI.FederatedPointerEvent) => {
		if (!dragging.current || !graphicsRef.current?.parent) return;

		const dragPointerEnd = event.getLocalPosition(graphicsRef.current.parent);
		onMove(
			dragPointerEnd.x,
			dragPointerEnd.y,
		);
	});

	const onPointerDown = useCallback((event: PIXI.FederatedPointerEvent) => {
		if (event.button !== 1) {
			event.stopPropagation();
			setHeld(true);
			pointerDown.current = Date.now();
			wheelUsedDuringPress.current = false;
		}
	}, []);

	const onPointerUp = useEvent((_event: PIXI.FederatedPointerEvent) => {
		dragging.current = null;
		if (
			pointerDown.current !== null &&
			!wheelUsedDuringPress.current &&
			Date.now() < pointerDown.current + CHARACTER_WAIT_DRAG_THRESHOLD
		) {
			// Reset on short click
			setRotation(0);
		}
		pointerDown.current = null;
		wheelUsedDuringPress.current = false;
		setHeld(false);
	});

	const onPointerMove = useCallback((event: PIXI.FederatedPointerEvent) => {
		if (pointerDown.current !== null) {
			event.stopPropagation();
		}
		if (dragging.current) {
			onDragMove(event);
		} else if (
			pointerDown.current !== null &&
			Date.now() >= pointerDown.current + CHARACTER_WAIT_DRAG_THRESHOLD
		) {
			onDragStart(event);
		}
	}, [onDragMove, onDragStart]);

	const { currentPosition, currentAngle } = useMemo((): { currentPosition: PIXI.Point; currentAngle: number; } => {
		const point = new PIXI.Point(handleX, handleY);
		const m = new PIXI.Matrix().identity();
		const link = new PIXI.Point();
		let tmpAngle = 0;
		{
			const value = characterState.getActualCharacterRotation();
			tmpAngle += value;
			link.set(rotationPivot.x, rotationPivot.y);
			m.apply(link, link);
			m
				.translate(-link.x, -link.y)
				.rotate(value * PIXI.DEG_TO_RAD)
				.translate(link.x, link.y);
		}
		return {
			currentPosition: m.apply(point, point),
			currentAngle: tmpAngle,
		};
	}, [handleX, handleY, characterState, rotationPivot.x, rotationPivot.y]);

	return (
		<MovementHelperGraphics
			ref={ graphicsRef }
			theme={ held ? 'active' : hover ? 'hover' : 'normal' }
			radius={ hitAreaRadius }
			colorLeftRight={ 0xcccccc }
			angle={ currentAngle }
			position={ useMemo((): PointLike => ({ x: currentPosition.x, y: currentPosition.y }), [currentPosition]) }
			hitArea={ hitArea }
			eventMode='static'
			cursor='move'
			onpointerdown={ onPointerDown }
			onpointerup={ onPointerUp }
			onpointerupoutside={ onPointerUp }
			onglobalpointermove={ onPointerMove }
			onpointerenter={ useCallback(() => {
				setHover(true);
			}, []) }
			onpointerleave={ useCallback(() => {
				setHover(false);
			}, []) }
		/>
	);
}

type PosingToolIKHandleProps = {
	ikHandle: Immutable<InversePosingHandle>;
	characterState: AssetFrameworkCharacterState;
	setPose: (poseChange: PartialAppearancePose) => void;
	/** Posing is blocked: the handle must not react to the mouse wheel (and must not capture it) */
	disabled?: boolean;
};

/** A single inverse kinematics posing handle. Handles are defined in asset repository. */
function PosingToolIKHandle({
	ikHandle,
	characterState,
	setPose,
	disabled = false,
}: PosingToolIKHandleProps): ReactElement {
	const assetManager = useAssetManager();

	const hitAreaRadius = 25;
	const hitArea = useMemo(() => new PIXI.Rectangle(-hitAreaRadius, -hitAreaRadius, 2 * hitAreaRadius, 2 * hitAreaRadius), [hitAreaRadius]);
	const graphicsRef = useRef<PIXI.Graphics>(null);

	const dragging = useRef<PIXI.Point | null>(null);
	/** Time at which user pressed button/touched */
	const pointerDown = useRef<number | null>(null);
	const [open, setOpen] = useState(true);
	const styleHasOpen = ikHandle.style === 'hand-left' || ikHandle.style === 'hand-right';

	const [held, setHeld] = useState(false);
	const [hover, setHover] = useState(false);

	/** Set when the wheel was used during the current press, so releasing doesn't count as a click */
	const wheelUsedDuringPress = useRef(false);

	const armKey = ikHandle.style === 'hand-right' ? 'rightArm' : 'leftArm';
	const stepRotation = useCycleStepper(
		ArmRotationSchema.options,
		characterState.requestedPose[armKey].rotation,
		useCallback((armRotation) => setPose({ [armKey]: { rotation: armRotation } }), [armKey, setPose]),
	);

	// Works while hovering the handle, and also while holding/dragging it (but never while posing is blocked)
	const onWheel = useWheelStepper(!disabled && styleHasOpen, (direction) => {
		wheelUsedDuringPress.current = true;
		stepRotation(direction);
	});

	const bones = useMemo((): readonly BoneDefinition[] => {
		const tmpBones: BoneDefinition[] = [];

		let parentBone: BoneDefinition | undefined = assetManager.getBoneByName(ikHandle.parentBone);
		while (parentBone != null) {
			tmpBones.unshift(parentBone);
			parentBone = parentBone.parent;
		}

		return tmpBones;
	}, [assetManager, ikHandle]);

	const evaluator = useCharacterPoseEvaluator(characterState.assetManager, characterState.actualPose);
	const handlePosition = useMemo(() => evaluator.evalTransform([ikHandle.x, ikHandle.y], ikHandle.transforms ?? EMPTY_ARRAY), [ikHandle, evaluator]);

	const onMove = useEvent((x: number, y: number): void => {
		const result = FindInverseKinematicOptimum(
			bones,
			handlePosition,
			[x, y],
			bones.map((b) => (characterState.actualPose.bones[b.name] ?? 0)),
		);

		const newRotation: Record<string, number> = {};
		Assert(result.length === bones.length);
		for (let i = 0; i < bones.length; i++) {
			newRotation[bones[i].name] = result[i];
		}
		setPose({ bones: newRotation });
	});

	const onDragStart = useCallback((event: PIXI.FederatedPointerEvent) => {
		if (dragging.current || !graphicsRef.current?.parent) return;
		dragging.current = event.getLocalPosition<PIXI.Point>(graphicsRef.current.parent);
	}, []);

	const onDragMove = useEvent((event: PIXI.FederatedPointerEvent) => {
		if (!dragging.current || !graphicsRef.current?.parent) return;

		const dragPointerEnd = event.getLocalPosition(graphicsRef.current.parent);
		onMove(
			dragPointerEnd.x,
			dragPointerEnd.y,
		);
	});

	const onPointerDown = useCallback((event: PIXI.FederatedPointerEvent) => {
		if (event.button !== 1) {
			event.stopPropagation();
			setHeld(true);
			pointerDown.current = Date.now();
			wheelUsedDuringPress.current = false;
		}
	}, []);

	const onPointerUp = useEvent((_event: PIXI.FederatedPointerEvent) => {
		dragging.current = null;
		if (
			pointerDown.current !== null &&
			!wheelUsedDuringPress.current &&
			Date.now() < pointerDown.current + CHARACTER_WAIT_DRAG_THRESHOLD
		) {
			// Handle short click
			if (styleHasOpen) {
				// Toggle open for those that support that
				setOpen((v) => !v);
			} else {
				// Reset all relevant bones on short click
				const newRotation: Record<string, number> = {};
				for (const b of bones) {
					newRotation[b.name] = 0;
				}
				setPose({ bones: newRotation });
			}
		}
		pointerDown.current = null;
		wheelUsedDuringPress.current = false;
		setHeld(false);
	});

	const onPointerMove = useCallback((event: PIXI.FederatedPointerEvent) => {
		if (pointerDown.current !== null) {
			event.stopPropagation();
		}
		if (dragging.current) {
			onDragMove(event);
		} else if (
			pointerDown.current !== null &&
			Date.now() >= pointerDown.current + CHARACTER_WAIT_DRAG_THRESHOLD
		) {
			onDragStart(event);
		}
	}, [onDragMove, onDragStart]);

	const { currentPosition, currentAngle } = useMemo((): { currentPosition: PIXI.Point; currentAngle: number; } => {
		const point = new PIXI.Point(...handlePosition);
		const m = new PIXI.Matrix().identity();
		const link = new PIXI.Point();
		let tmpAngle = 0;
		for (const b of bones) {
			const value = (characterState.actualPose.bones[b.name] ?? 0) * (b.isMirror ? -1 : 1);
			tmpAngle += value;
			link.set(b.x, b.y);
			m.apply(link, link);
			m
				.translate(-link.x, -link.y)
				.rotate(value * PIXI.DEG_TO_RAD)
				.translate(link.x, link.y);
		}
		return {
			currentPosition: m.apply(point, point),
			currentAngle: tmpAngle,
		};
	}, [handlePosition, bones, characterState.actualPose]);

	const drawExtra = useCallback((g: PIXI.GraphicsContext) => {
		if (ikHandle.style === 'hand-left' || ikHandle.style === 'hand-right') {
			/** Sized 32x32 */
			const POSING_ICON_PATH = 'M20.903 24.014l2.959-3.984 3.475-3.32s-1.158-1.381-2.59-1.381c-.643 0-1.232.184-1.77.552s-1.023.918-1.463 1.655c-.615.215-1.094.42-1.438.615-.076-.766-.168-1.333-.275-1.7l1.996-7.748c.473-1.868.586-2.812-.539-3.312s-2.275.879-2.867 2.637l-1.893 5.983.057-7.694c0-1.889-.596-2.833-1.788-2.833-1.204 0-1.805.837-1.805 2.51v7.692l-1.936-6.738c-.48-1.192-1.325-2.366-2.45-1.991s-1.072 2.226-.76 3.411l1.725 6.569-2.782-4.595c-.851-1.475-2.319-1.76-2.651-1.416-.529.549-.883 1.717.077 3.394l3.069 5.343 2.74 9.492V29h8v-2.379c.929-.637 1.732-1.506 2.909-2.607h0z';

			const iconButtonSize = 1.8 * (hitAreaRadius / 32);
			g
				.rotate(90 * PIXI.DEG_TO_RAD)
				.transform(iconButtonSize, 0, 0, iconButtonSize, -15 * iconButtonSize, -15 * iconButtonSize)
				.scale(ikHandle.style === 'hand-left' ? 1 : -1, -1)
				.path(new PIXI.GraphicsPath(POSING_ICON_PATH))
				.resetTransform()
				.fill({ color: 0xffffff, alpha: open ? 1 : 0.75 });
		}
	}, [hitAreaRadius, ikHandle, open]);

	return (
		<>
			<MovementHelperGraphics
				ref={ graphicsRef }
				theme={ held ? 'active' : hover ? 'hover' : 'normal' }
				radius={ hitAreaRadius }
				colorUpDown={ (ikHandle.style === 'up-down' || ikHandle.style === 'move') ? 0xcccccc : undefined }
				colorLeftRight={ (ikHandle.style === 'left-right' || ikHandle.style === 'move') ? 0xcccccc : undefined }
				drawExtra={ drawExtra }
				angle={ currentAngle }
				position={ useMemo((): PointLike => ({ x: currentPosition.x, y: currentPosition.y }), [currentPosition]) }
				hitArea={ hitArea }
				eventMode='static'
				cursor='move'
				onpointerdown={ onPointerDown }
				onpointerup={ onPointerUp }
				onpointerupoutside={ onPointerUp }
				onglobalpointermove={ onPointerMove }
				onpointerenter={ useCallback(() => {
					setHover(true);
				}, []) }
				onpointerleave={ useCallback(() => {
					setHover(false);
				}, []) }
				onwheel={ onWheel }
			/>
			{ (open && styleHasOpen) ? (
				<Container
					angle={ currentAngle }
					position={ { x: currentPosition.x, y: currentPosition.y } }
				>
					{ (ikHandle.style === 'hand-left' || ikHandle.style === 'hand-right') ? (
						<>
							<PosingStateHelperGraphics
								values={ ArmRotationSchema.options }
								centerValue={ ArmRotationSchema.options.indexOf('forward') }
								value={ characterState.requestedPose[ikHandle.style === 'hand-left' ? 'leftArm' : 'rightArm'].rotation }
								actualValue={ characterState.actualPose[ikHandle.style === 'hand-left' ? 'leftArm' : 'rightArm'].rotation }
								onChange={ (newValue) => {
									setPose({
										[ikHandle.style === 'hand-left' ? 'leftArm' : 'rightArm']: {
											rotation: newValue,
										},
									});
								} }
								x={ ikHandle.style === 'hand-left' ? -60 : 60 }
								y={ 0 }
								angle={ 90 }
							/>
							<PosingStateHelperGraphics
								values={ ArmFingersSchema.options }
								value={ characterState.requestedPose[ikHandle.style === 'hand-left' ? 'leftArm' : 'rightArm'].fingers }
								actualValue={ characterState.actualPose[ikHandle.style === 'hand-left' ? 'leftArm' : 'rightArm'].fingers }
								centerValue={ 1 }
								onChange={ (newValue) => {
									setPose({
										[ikHandle.style === 'hand-left' ? 'leftArm' : 'rightArm']: {
											fingers: newValue,
										},
									});
								} }
								x={ 0 }
								y={ 60 }
								angle={ ikHandle.style === 'hand-left' ? 180 : 0 }
							/>
						</>
					) : null }
				</Container>
			) : null }
		</>
	);
}

type PosingToolBoneProps = {
	bonePoseOverride?: Readonly<PointLike>;
	definition: BoneDefinition;
	characterState: AssetFrameworkCharacterState;
	onRotate: (newRotation: number) => void;
};

function PosingToolBone({
	bonePoseOverride,
	definition,
	characterState,
	onRotate,
}: PosingToolBoneProps): ReactElement {
	const { interfaceAccentColor } = useAccountSettings();

	const radius = 30;
	const arrowBodyLength = 10;
	const arrowWidthInner = 2;
	const arrowWidth = 8;
	const centerOffset = 5;

	const hitArea = useMemo(() => new PIXI.Rectangle(-radius, -radius, 2 * radius, 2 * radius), [radius]);
	const graphicsRef = useRef<PIXI.Graphics>(null);

	const evaluator = useCharacterPoseEvaluator(characterState.assetManager, characterState.actualPose);

	const [posX, posY, angle] = useMemo((): [number, number, number] => {
		let rotation = evaluator.getBoneLikeValue(definition.name) + (definition.baseRotation ?? 0);
		const pos = new Vector2(
			bonePoseOverride?.x ?? (definition.x + (definition.uiPositionOffset?.[0] ?? 0)),
			bonePoseOverride?.y ?? (definition.y + (definition.uiPositionOffset?.[1] ?? 0)),
		);
		if (definition.parent) {
			rotation += evaluator.getBoneLikeValue(definition.parent.name);
			evaluator.skinPoint(pos, [
				{ bone: definition.parent.name, weight: 1 },
			]);
		}
		if (definition.isMirror) {
			rotation = 180 - rotation;
		}
		return [pos.x, pos.y, rotation];
	}, [definition, evaluator, bonePoseOverride]);

	const onMove = useEvent((x: number, y: number): void => {
		let graphicsAngle = Vector2GetAngle(x - posX, y - posY);
		if (definition.isMirror) {
			graphicsAngle = ((180 + 360) - graphicsAngle) % 360;
		}
		if (definition.parent) {
			graphicsAngle -= evaluator.getBoneLikeValue(definition.parent.name);
		}
		let rotation = graphicsAngle - (definition.baseRotation ?? 0);
		rotation = (Math.round(rotation)) % 360;
		if (rotation < -180) {
			rotation += 360;
		} else if (rotation > 180) {
			rotation -= 360;
		}
		onRotate(rotation);
	});

	const [held, setHeld] = useState(false);
	const [hover, setHover] = useState(false);

	const dragging = useRef<PIXI.Point | null>(null);
	/** Time at which user pressed button/touched */
	const pointerDown = useRef<number | null>(null);

	const onDragStart = useCallback((event: PIXI.FederatedPointerEvent) => {
		if (dragging.current || !graphicsRef.current?.parent) return;
		dragging.current = event.getLocalPosition<PIXI.Point>(graphicsRef.current.parent);
	}, []);

	const onDragMove = useEvent((event: PIXI.FederatedPointerEvent) => {
		if (!dragging.current || !graphicsRef.current?.parent) return;

		const dragPointerEnd = event.getLocalPosition(graphicsRef.current.parent);
		onMove(
			dragPointerEnd.x,
			dragPointerEnd.y,
		);
	});

	const onPointerDown = useCallback((event: PIXI.FederatedPointerEvent) => {
		if (event.button !== 1) {
			event.stopPropagation();
			setHeld(true);
			pointerDown.current = Date.now();
		}
	}, []);

	const onPointerUp = useEvent((_event: PIXI.FederatedPointerEvent) => {
		dragging.current = null;
		if (
			pointerDown.current !== null &&
			Date.now() < pointerDown.current + CHARACTER_WAIT_DRAG_THRESHOLD
		) {
			onRotate(0);
		}
		pointerDown.current = null;
		setHeld(false);
	});

	const onPointerMove = useCallback((event: PIXI.FederatedPointerEvent) => {
		if (pointerDown.current !== null) {
			event.stopPropagation();
		}
		if (dragging.current) {
			onDragMove(event);
		} else if (
			pointerDown.current !== null &&
			Date.now() >= pointerDown.current + CHARACTER_WAIT_DRAG_THRESHOLD
		) {
			onDragStart(event);
		}
	}, [onDragMove, onDragStart]);

	const graphicsDraw = useCallback((g: PIXI.GraphicsContext) => {
		const color = new Color('#ffffff').mixSrgb(new Color(interfaceAccentColor), held ? 0.65 : hover ? 0.35 : 0).toHex();

		g
			.ellipse(0, 0, radius, radius)
			.fill({ color: 0x000000, alpha: 0.4 })
			.stroke({ width: 4, color, alpha: 1 })
			.poly([
				centerOffset, -arrowWidthInner,
				centerOffset + arrowBodyLength, -arrowWidthInner,
				centerOffset + arrowBodyLength, -arrowWidth,
				radius, 0,
				centerOffset + arrowBodyLength, arrowWidth,
				centerOffset + arrowBodyLength, arrowWidthInner,
				centerOffset, arrowWidthInner,
			])
			.fill({ color: 0xffffff, alpha: 1 })
			.ellipse(0, 0, centerOffset, centerOffset)
			.fill({ color: 0xffffff, alpha: 1 });
	}, [held, hover, interfaceAccentColor]);

	return (
		<Graphics
			ref={ graphicsRef }
			x={ posX }
			y={ posY }
			angle={ angle }
			draw={ graphicsDraw }
			eventMode='static'
			cursor='move'
			hitArea={ hitArea }
			onpointerdown={ onPointerDown }
			onpointerup={ onPointerUp }
			onpointerupoutside={ onPointerUp }
			onglobalpointermove={ onPointerMove }
			onpointerenter={ useCallback(() => {
				setHover(true);
			}, []) }
			onpointerleave={ useCallback(() => {
				setHover(false);
			}, []) }
		/>
	);
}

function SwitchHandPositionButton({
	position,
	radius,
	disabled = false,
	onClick,
	onWheelStep,
	poseIndex,
	poseCount,
}: {
	position: Readonly<PointLike>;
	radius: number;
	/** Posing is blocked: the button must not react to the mouse wheel (and must not capture it) */
	disabled?: boolean;
	onClick: () => void;
	onWheelStep: (direction: 1 | -1) => void;
	poseIndex: number;
	poseCount: number;
}): ReactElement {
	const { interfaceAccentColor } = useAccountSettings();
	const accentColor = useInterfaceAccentColorPacked();
	const hitArea = useMemo(() => new PIXI.Rectangle(-radius, -radius, 2 * radius, 2 * radius), [radius]);
	const heldRef = useRef(false);
	/** Set when the wheel was used during the current press, so releasing doesn't count as a click */
	const wheelUsedDuringPress = useRef(false);
	const [held, setHeld] = useState(false);
	const [hover, setHover] = useState(false);

	const onWheel = useWheelStepper(!disabled, (direction) => {
		wheelUsedDuringPress.current = true;
		onWheelStep(direction);
	});
	/** Sized 32x32 */
	const POSING_ICON_PATH_1 = 'M25 14a1 1 0 0 1-1-1v-2a5.006 5.006 0 0 0-5-5h-2a1 1 0 0 1 0-2h2a7.008 7.008 0 0 1 7 7v2a1 1 0 0 1-1 1z';
	const POSING_ICON_PATH_2 = 'M17 8a1 1 0 0 1-.707-.293l-2-2a1 1 0 0 1 0-1.414l2-2a1 1 0 1 1 1.414 1.414L16.414 5l1.293 1.293A1 1 0 0 1 17 8zm-4 20h-2a5.006 5.006 0 0 1-5-5v-4a1 1 0 0 1 2 0v4a3 3 0 0 0 3 3h2a1 1 0 0 1 0 2z';
	const POSING_ICON_PATH_3 = 'M13 30a1 1 0 0 1-.707-1.707L13.586 27l-1.293-1.293a1 1 0 0 1 1.414-1.414l2 2a1 1 0 0 1 0 1.414l-2 2A1 1 0 0 1 13 30zm-1.762-16.966l1.598-2.152 1.877-1.793s-.625-.746-1.399-.746c-.347 0-.665.099-.956.298s-.553.496-.79.894a4.97 4.97 0 0 0-.777.332c-.041-.414-.091-.72-.149-.918l1.078-4.185c.255-1.009.317-1.519-.291-1.789S10.2 3.45 9.881 4.4L8.858 7.631l.031-4.156c0-1.02-.322-1.53-.966-1.53-.65 0-.975.452-.975 1.356v4.155l-1.045-3.64c-.259-.644-.716-1.278-1.323-1.075S4 3.943 4.169 4.583L5.1 8.132 3.598 5.65c-.46-.797-1.253-.951-1.432-.765-.286.297-.477.927.042 1.833l1.658 2.886 1.48 5.127v.997h4.321v-1.285c.502-.344.936-.813 1.571-1.408zm9.382 5.925l-1.598 2.152-1.877 1.793s.625.746 1.399.746c.347 0 .665-.099.956-.298s.553-.496.79-.894a4.97 4.97 0 0 0 .777-.332c.041.414.091.72.149.918l-1.078 4.185c-.255 1.009-.317 1.519.291 1.789s1.229-.475 1.549-1.424L23 24.362l-.031 4.156c0 1.02.322 1.53.966 1.53.65 0 .975-.452.975-1.356v-4.155l1.046 3.639c.259.644.716 1.278 1.323 1.075s.579-1.202.411-1.842l-.932-3.548 1.503 2.482c.46.797 1.253.951 1.432.765.286-.297.477-.927-.042-1.833l-1.658-2.886-1.48-5.127v-.997h-4.321v1.285c-.502.344-.936.813-1.571 1.408z';

	const onPointerDown = useCallback((event: PIXI.FederatedPointerEvent) => {
		if (event.button !== 1) {
			event.stopPropagation();
			setHeld(true);
			heldRef.current = true;
			wheelUsedDuringPress.current = false;
		}
	}, []);

	const onPointerUp = useCallback((event: PIXI.FederatedPointerEvent) => {
		if (heldRef.current) {
			event.stopPropagation();
			heldRef.current = false;
			if (!wheelUsedDuringPress.current) {
				onClick();
			}
		}
		wheelUsedDuringPress.current = false;
		setHeld(false);
	}, [onClick]);

	const onPointerUpOutside = useCallback((_event: PIXI.FederatedPointerEvent) => {
		heldRef.current = false;
		wheelUsedDuringPress.current = false;
		setHeld(false);
	}, []);

	const graphicsDraw = useCallback((g: PIXI.GraphicsContext) => {
		const currentStart = poseIndex / poseCount;
		const color = new Color('#ffffff').mixSrgb(new Color(interfaceAccentColor), held ? 0.65 : hover ? 0.35 : 0).toHex();

		g
			.rect(-radius, -radius + (2 * radius * currentStart), 2 * radius, 2 * radius / poseCount)
			.fill({ color: accentColor, alpha: 1 });

		g
			.rect(-radius, -radius, 2 * radius, 2 * radius)
			.fill({ color: 0x000000, alpha: 0.4 })
			.stroke({ width: 4, color, alpha: 1 });

		const iconButtonSize = 1.8 * (radius / 32);
		g
			.transform(iconButtonSize, 0, 0, iconButtonSize, -16 * iconButtonSize, -16 * iconButtonSize)
			.path(new PIXI.GraphicsPath(POSING_ICON_PATH_1))
			.path(new PIXI.GraphicsPath(POSING_ICON_PATH_2))
			.path(new PIXI.GraphicsPath(POSING_ICON_PATH_3))
			.resetTransform()
			.fill({ color: 0xffffff, alpha: 1 });
	}, [accentColor, radius, poseIndex, poseCount, held, hover, interfaceAccentColor]);

	return (
		<Graphics
			position={ position }
			draw={ graphicsDraw }
			eventMode='static'
			cursor='pointer'
			hitArea={ hitArea }
			onpointerdown={ onPointerDown }
			onpointerup={ onPointerUp }
			onpointerupoutside={ onPointerUpOutside }
			onpointerenter={ useCallback(() => {
				setHover(true);
			}, []) }
			onpointerleave={ useCallback(() => {
				setHover(false);
			}, []) }
			onwheel={ onWheel }
		/>
	);
}

function ExitPosingUiButton({
	position,
	radius,
	onClick,
}: {
	position: Readonly<PointLike>;
	radius: number;
	onClick: () => void;
}): ReactElement {
	const innerWidth = 2;
	const sideGap = 5;

	const hitArea = useMemo(() => new PIXI.Rectangle(-radius, -radius, 2 * radius, 2 * radius), [radius]);
	const heldRef = useRef(false);
	const [held, setHeld] = useState(false);
	const [hover, setHover] = useState(false);

	const onPointerDown = useCallback((event: PIXI.FederatedPointerEvent) => {
		if (event.button !== 1) {
			event.stopPropagation();
			setHeld(true);
			heldRef.current = true;
		}
	}, []);

	const onPointerUp = useCallback((event: PIXI.FederatedPointerEvent) => {
		if (heldRef.current) {
			event.stopPropagation();
			heldRef.current = false;
			onClick();
		}
		setHeld(false);
	}, [onClick]);

	const onPointerUpOutside = useCallback((_event: PIXI.FederatedPointerEvent) => {
		heldRef.current = false;
		setHeld(false);
	}, []);

	const graphicsDraw = useCallback((g: PIXI.GraphicsContext) => {
		g
			.ellipse(0, 0, radius, radius)
			.fill({ color: 0x880000, alpha: 0.4 })
			.stroke({ width: 4, color: held ? '#ff0000' : hover ? '#ff6666' : '#ffaaaa', alpha: 1 })
			.poly([
				innerWidth, -innerWidth,
				radius - sideGap, -innerWidth,
				radius - sideGap, innerWidth,
				innerWidth, innerWidth,
				innerWidth, radius - sideGap,
				-innerWidth, radius - sideGap,
				-innerWidth, innerWidth,
				-(radius - sideGap), innerWidth,
				-(radius - sideGap), -innerWidth,
				-innerWidth, -innerWidth,
				-innerWidth, -(radius - sideGap),
				innerWidth, -(radius - sideGap),
			])
			.fill({ color: 0xaa0000, alpha: 1 });
	}, [radius, held, hover]);

	return (
		<Graphics
			position={ position }
			angle={ 45 }
			draw={ graphicsDraw }
			eventMode='static'
			cursor='pointer'
			hitArea={ hitArea }
			onpointerdown={ onPointerDown }
			onpointerup={ onPointerUp }
			onpointerupoutside={ onPointerUpOutside }
			onpointerenter={ useCallback(() => {
				setHover(true);
			}, []) }
			onpointerleave={ useCallback(() => {
				setHover(false);
			}, []) }
		/>
	);
}

function TurnAroundButton({
	position,
	radiusSmall,
	radiusBig,
	onClick,
}: {
	position: Readonly<PointLike>;
	radiusSmall: number;
	radiusBig: number;
	onClick: () => void;
}): ReactElement {
	const { interfaceAccentColor } = useAccountSettings();
	const arrowheadLength = 0.4 * radiusBig;
	const innerSize = 0.2 * radiusSmall;
	const arrowheadWidth = 0.6 * radiusSmall;
	const edgeWidth = 4;

	const hitArea = useMemo(() => new PIXI.Rectangle(-radiusBig, -radiusSmall, 2 * radiusBig, 2 * radiusSmall), [radiusBig, radiusSmall]);
	const heldRef = useRef(false);
	const [held, setHeld] = useState(false);
	const [hover, setHover] = useState(false);

	const onPointerDown = useCallback((event: PIXI.FederatedPointerEvent) => {
		if (event.button !== 1) {
			event.stopPropagation();
			setHeld(true);
			heldRef.current = true;
		}
	}, []);

	const onPointerUp = useCallback((event: PIXI.FederatedPointerEvent) => {
		if (heldRef.current) {
			event.stopPropagation();
			heldRef.current = false;
			onClick();
		}
		setHeld(false);
	}, [onClick]);

	const onPointerUpOutside = useCallback((_event: PIXI.FederatedPointerEvent) => {
		heldRef.current = false;
		setHeld(false);
	}, []);

	const graphicsDraw = useCallback((g: PIXI.GraphicsContext) => {
		const color = new Color('#ffffff').mixSrgb(new Color(interfaceAccentColor), held ? 0.65 : hover ? 0.35 : 0).toHex();

		g
			.rect(-radiusBig, -radiusSmall, 2 * radiusBig, 2 * radiusSmall)
			.fill({ color: 0x880000, alpha: 0.4 })
			.stroke({ width: 4, color, alpha: 1 })
			.poly([
				radiusBig - edgeWidth - arrowheadLength, -innerSize,
				radiusBig - edgeWidth - arrowheadLength, -arrowheadWidth,
				radiusBig - edgeWidth, 0,
				radiusBig - edgeWidth - arrowheadLength, arrowheadWidth,
				radiusBig - edgeWidth - arrowheadLength, innerSize,

				- radiusBig + edgeWidth + arrowheadLength, innerSize,
				- radiusBig + edgeWidth + arrowheadLength, arrowheadWidth,
				- radiusBig + edgeWidth, 0,
				- radiusBig + edgeWidth + arrowheadLength, -arrowheadWidth,
				- radiusBig + edgeWidth + arrowheadLength, -innerSize,
			])
			.fill({ color: 0xffffff, alpha: 1 });
	}, [arrowheadLength, arrowheadWidth, innerSize, radiusBig, radiusSmall, held, hover, interfaceAccentColor]);

	return (
		<Graphics
			position={ position }
			draw={ graphicsDraw }
			eventMode='static'
			cursor='pointer'
			hitArea={ hitArea }
			onpointerdown={ onPointerDown }
			onpointerup={ onPointerUp }
			onpointerupoutside={ onPointerUpOutside }
			onpointerenter={ useCallback(() => {
				setHover(true);
			}, []) }
			onpointerleave={ useCallback(() => {
				setHover(false);
			}, []) }
		/>
	);
}

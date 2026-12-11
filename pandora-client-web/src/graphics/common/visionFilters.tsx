import { clamp } from 'lodash-es';
import {
	AssertNever,
	EMPTY_ARRAY,
	ICharacterRoomData,
	type CharacterHideSetting,
} from 'pandora-common';
import * as PIXI from 'pixi.js';
import { createContext, useCallback, useContext, useMemo, useRef, type ReactElement } from 'react';
import { Character, useCharacterData, useCharacterRestrictionManager } from '../../character/character.ts';
import type { ChildrenProps } from '../../common/reactTypes.ts';
import { useAccountContacts } from '../../components/accountContacts/accountContactContext.ts';
import { usePlayerState } from '../../components/gameContext/playerContextProvider.tsx';
import { useObservable } from '../../observable.ts';
import { useAccountSettings } from '../../services/accountLogic/accountManagerHooks.ts';
import { useActionSpaceContext } from '../../services/gameLogic/gameStateHooks.ts';
import { CharacterTemporaryHiding } from '../../ui/screens/room/roomState.ts';
import { RoomRadialFadeFilterContext, useBlindfoldVisionAnchorScope } from './blindfoldVisionOverlay.tsx';
import { BlindfoldRadialFadeFilter, CreateGrayWorldFilter } from './blindfoldVisionFilter.ts';
import { BuildBlindRadialVisionSettings, BuildRadialVisionLevelSettings, MAX_BLINDNESS_LEVEL, type RadialBlindnessLevel } from './visionEffectConfig.ts';

export const RoomBlindnessPreviewContext = createContext<{
	blindness: number;
	radial?: RadialBlindnessLevel;
	keepAvatarVisible: boolean;
	blur: number;
	grayWorld: number;
} | null>(null);

export type VisionFilterBypass = null | 'no-ghost' | 'bypass';
const VisionFilterBypassContext = createContext<VisionFilterBypass>(null);

export function VisionFilterBypass({ children, setting }: ChildrenProps & { setting: VisionFilterBypass; }): ReactElement {
	return (
		<VisionFilterBypassContext.Provider value={ setting }>
			{ children }
		</VisionFilterBypassContext.Provider>
	);
}

export type PlayerVisionFiltersOptions = {
	readonly includeBlindnessFilter?: boolean;
	readonly makeRadialFilter?: (() => PIXI.Filter) | null;
};

export function usePlayerVisionFiltersFactory(targetIsPlayer: boolean, options?: PlayerVisionFiltersOptions): () => readonly PIXI.Filter[] {
	const { player, globalState } = usePlayerState();
	const spaceContext = useActionSpaceContext();
	const restrictionManager = useCharacterRestrictionManager(player, globalState, spaceContext);
	const preview = useContext(RoomBlindnessPreviewContext);
	const inheritedRadialFilter = useContext(RoomRadialFadeFilterContext);
	const makeRadialFilter = options?.makeRadialFilter ?? inheritedRadialFilter;
	const blindness = preview?.blindness ?? restrictionManager.getBlindness();
	const blurines = clamp(preview?.blur ?? restrictionManager.getEffects().blurVision, 0, 16);
	const grayWorld = preview?.grayWorld ?? 0;
	const keepAvatarVisible = preview?.keepAvatarVisible ?? true;
	const bypass = useContext(VisionFilterBypassContext);
	const includeBlindnessFilter = preview != null || (makeRadialFilter == null && (options?.includeBlindnessFilter ?? true));

	return useCallback((): PIXI.Filter[] => {
		if ((targetIsPlayer && keepAvatarVisible) || bypass === 'bypass')
			return [];
		const filters: PIXI.Filter[] = [];

		if (includeBlindnessFilter && blindness > 0) {
			const filter = new PIXI.ColorMatrixFilter({ resolution: 'inherit' });
			filter.brightness(1 - blindness / MAX_BLINDNESS_LEVEL, false);
			filters.push(filter);
		}

		if (blurines > 0) {
			const log = Math.ceil(Math.log2(blurines)) || 0;
			const filter = new PIXI.BlurFilter({
				resolution: 'inherit',
				strength: blurines,
				quality: log + 1,
				kernelSize: 5 + 2 * log,
			});
			filters.push(filter);
		}

		const grayWorldFilter = CreateGrayWorldFilter(grayWorld);
		if (grayWorldFilter != null)
			filters.push(grayWorldFilter);
		if (makeRadialFilter != null)
			filters.push(makeRadialFilter());

		return filters;
	}, [blindness, blurines, grayWorld, includeBlindnessFilter, keepAvatarVisible, makeRadialFilter, targetIsPlayer, bypass]);
}

export function usePlayerVisionFilters(targetIsPlayer: boolean, options?: PlayerVisionFiltersOptions): readonly PIXI.Filter[] {
	const factory = usePlayerVisionFiltersFactory(targetIsPlayer, options);
	return useMemo(factory, [factory]);
}

export function usePlayerRoomVision(frameWidth: number, frameHeight: number) {
	const { player, globalState } = usePlayerState();
	const spaceContext = useActionSpaceContext();
	const restrictionManager = useCharacterRestrictionManager(player, globalState, spaceContext);
	const blindness = restrictionManager.getBlindness();
	const blindVisionProfile = restrictionManager.getProperties().vision.blind?.profile;
	const bypass = useContext(VisionFilterBypassContext);
	const preview = useContext(RoomBlindnessPreviewContext);

	const settings = useMemo(() => {
		if (bypass === 'bypass')
			return undefined;
		if (preview == null)
			return BuildBlindRadialVisionSettings(blindness, frameWidth, frameHeight, blindVisionProfile);
		return preview.radial == null ? undefined : BuildRadialVisionLevelSettings(preview.radial, frameWidth, frameHeight);
	}, [blindness, blindVisionProfile, bypass, frameWidth, frameHeight, preview]);
	const scope = useBlindfoldVisionAnchorScope(player.id, settings != null);
	const fadeFrame = useRef<PIXI.Sprite>(null);
	const keepAvatarVisible = preview?.keepAvatarVisible ?? true;
	const makeRadialFilter = useMemo(() => {
		// Filter the original draw layers so foreground objects still occlude the viewer.
		return keepAvatarVisible && settings != null
			? () => new BlindfoldRadialFadeFilter(settings, fadeFrame, scope?.anchors, true)
			: null;
	}, [keepAvatarVisible, settings, scope]);
	return { settings, scope, fadeFrame, makeRadialFilter };
}

type CharacterDisplayStyle = CharacterHideSetting | 'darken';
export function useCharacterDisplayStyle(character: Character<ICharacterRoomData>): CharacterDisplayStyle {
	const {
		accountId,
		onlineStatus,
	} = useCharacterData(character);
	const blockedAccounts = useAccountContacts('blocked');

	const { interfaceChatroomOfflineCharacterFilter, interfaceChatroomBlockedCharacterFilter } = useAccountSettings();
	const characterHiding = useObservable(CharacterTemporaryHiding);
	const bypass = useContext(VisionFilterBypassContext);

	const online = onlineStatus !== 'offline' || bypass != null;
	const isBlocked = blockedAccounts.some((a) => a.id === accountId);

	const displayStyle = characterHiding[character.id] ?? (
		(isBlocked && interfaceChatroomBlockedCharacterFilter !== 'normal') ? interfaceChatroomBlockedCharacterFilter :
		!online ? interfaceChatroomOfflineCharacterFilter :
		'normal'
	);

	// offline "icon" is handled by `RoomCharacterLabel` only
	return displayStyle === 'icon' ? 'normal' : displayStyle;
}

export function useCharacterDisplayFilters(displayStyle: CharacterDisplayStyle): readonly PIXI.Filter[] {
	return useMemo((): readonly PIXI.Filter[] => {
		switch (displayStyle) {
			case 'normal':
				return EMPTY_ARRAY;
			case 'darken': {
				const colorFilter = new PIXI.ColorMatrixFilter({ resolution: 'inherit' });
				colorFilter.brightness(0.4, true);
				return [colorFilter];
			}
			case 'ghost': {
				const colorFilter = new PIXI.ColorMatrixFilter({ resolution: 'inherit' });
				colorFilter.brightness(0.4, true);
				const alphaFilter = new PIXI.AlphaFilter({ alpha: 0.8, resolution: 'inherit' });
				return [colorFilter, alphaFilter];
			}
			case 'silhouette': {
				const colorFilter = new PIXI.ColorMatrixFilter({ resolution: 'inherit' });
				colorFilter.brightness(0, true);
				const alphaFilter = new PIXI.AlphaFilter({ alpha: 0.25, resolution: 'inherit' });
				return [colorFilter, alphaFilter];
			}
			case 'name-only':
			case 'hidden': {
				return [new PIXI.AlphaFilter({ alpha: 0 })];
			}
		}
		AssertNever(displayStyle);
	}, [displayStyle]);
}

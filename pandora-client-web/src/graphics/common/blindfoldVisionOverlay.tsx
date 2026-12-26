import { CharacterSize, type CharacterId } from 'pandora-common';
import { Texture, type Container as PixiContainer, type Filter, type Sprite as PixiSprite } from 'pixi.js';
import { createContext, useCallback, useMemo, useRef, type ReactElement, type RefObject } from 'react';
import type { ChildrenProps } from '../../common/reactTypes.ts';
import { Container } from '../baseComponents/container.ts';
import { Sprite } from '../baseComponents/sprite.ts';
import { BlindfoldRadialFadeFilter } from './blindfoldVisionFilter.ts';
import type { BlindfoldRadialFadeOptions } from './blindfoldVisionMath.ts';

// The front and back head art share this center in character image coordinates.
export const CHARACTER_HEAD_CENTER = { x: CharacterSize.WIDTH / 2, y: 288 };

type BlindfoldVisionAnchorScope = {
	characterId: CharacterId;
	anchors: Set<PixiContainer>;
};

export const BlindfoldVisionAnchorContext = createContext<BlindfoldVisionAnchorScope | null>(null);
export const RoomRadialFadeFilterContext = createContext<(() => Filter) | null>(null);

export function useBlindfoldVisionAnchorScope(characterId: CharacterId, enabled: boolean): BlindfoldVisionAnchorScope | null {
	return useMemo(() => enabled ? { characterId, anchors: new Set() } : null, [characterId, enabled]);
}

export function BlindfoldVisionAnchor({ scope }: { scope: BlindfoldVisionAnchorScope; }): ReactElement {
	const setAnchor = useCallback((anchor: PixiContainer | null) => {
		if (anchor == null)
			return;
		scope.anchors.add(anchor);
		return () => {
			scope.anchors.delete(anchor);
		};
	}, [scope]);

	return <Container ref={ setAnchor } position={ CHARACTER_HEAD_CENTER } visible={ false } />;
}

export function BlindfoldRoomCharacterLayer({ scope, makeRadialFilter = null, children }: ChildrenProps & {
	scope: BlindfoldVisionAnchorScope | null;
	makeRadialFilter?: (() => Filter) | null;
}): ReactElement {
	return (
		<BlindfoldVisionAnchorContext.Provider value={ scope }>
			<RoomRadialFadeFilterContext.Provider value={ makeRadialFilter }>
				<Container sortableChildren>{ children }</Container>
			</RoomRadialFadeFilterContext.Provider>
		</BlindfoldVisionAnchorContext.Provider>
	);
}

export function BlindfoldVisionOverlay({ settings, scope, frameRef, frameOnly = false }: {
	settings: BlindfoldRadialFadeOptions;
	scope: BlindfoldVisionAnchorScope | null;
	frameRef?: RefObject<PixiSprite | null>;
	frameOnly?: boolean;
}): ReactElement {
	const localRef = useRef<PixiSprite>(null);
	const sprite = frameRef ?? localRef;
	const filters = useMemo(() => frameOnly ? undefined : [new BlindfoldRadialFadeFilter(settings, sprite, scope?.anchors)],
		[settings, sprite, scope, frameOnly]);

	return (
		<Sprite
			ref={ sprite }
			texture={ Texture.WHITE }
			width={ settings.frameWidth }
			height={ settings.frameHeight }
			filters={ filters }
			renderable={ !frameOnly }
			eventMode='none'
		/>
	);
}

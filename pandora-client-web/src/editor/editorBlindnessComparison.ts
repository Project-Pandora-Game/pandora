import { CharacterSize } from 'pandora-common';
import { BASE_BLIND_RADIAL_VISION_LEVELS, type RadialBlindnessLevel } from '../graphics/common/visionEffectConfig.ts';

export const MAX_BLINDNESS_DIAMETER = CharacterSize.HEIGHT * 2;

export type EditorBlindnessComparison = {
	mode: 'manual' | 'classic' | 'radial';
	level: number;
	levels: readonly RadialBlindnessLevel[];
};

export const EDITOR_BLINDNESS_COMPARISON_DEFAULTS: EditorBlindnessComparison = {
	mode: 'manual',
	level: 1,
	levels: BASE_BLIND_RADIAL_VISION_LEVELS,
};

import { CharacterSize, type BlindVisionProfileName } from 'pandora-common';
import {
	Clamp01,
	type BlindfoldRadialFadeOptions,
	type RgbColor,
} from './blindfoldVisionMath.ts';

export const MAX_BLINDNESS_LEVEL = 10;

export type RadialBlindnessLevel = {
	readonly diameter: number;
	readonly fadePercent: number;
	readonly opacity: number;
};

// Array index is the blindness level. The Asset Editor can export a replacement.
export const BASE_BLIND_RADIAL_VISION_LEVELS = [
	{ diameter: 3000, fadePercent: 50, opacity: 0 }, // 0
	{ diameter: 2700, fadePercent: 50, opacity: 0.25 }, // 1
	{ diameter: 2400, fadePercent: 50, opacity: 0.45 }, // 2
	{ diameter: 2100, fadePercent: 50, opacity: 0.65 }, // 3
	{ diameter: 1800, fadePercent: 50, opacity: 0.82 }, // 4
	{ diameter: 1500, fadePercent: 50, opacity: 0.92 }, // 5
	{ diameter: 1200, fadePercent: 50, opacity: 1 }, // 6
	{ diameter: 900, fadePercent: 100, opacity: 1 }, // 7
	{ diameter: 600, fadePercent: 50, opacity: 1 }, // 8
	{ diameter: 300, fadePercent: 100, opacity: 1 }, // 9
	{ diameter: 92, fadePercent: 50, opacity: 1 }, // 10
] as const satisfies readonly RadialBlindnessLevel[] & { length: 11; };

export type BlindRadialVisionConfig = {
	readonly fullBlindnessAt: number;
	readonly referenceWidth: number;
	readonly referenceHeight: number;
	readonly centerX: number;
	readonly centerY: number;
	readonly clearRadiusAtNoBlindness: number;
	readonly clearRadiusAtFullBlindness: number;
	readonly darkRadiusAtNoBlindness: number;
	readonly darkRadiusAtFullBlindness: number;
	readonly opacityAtNoBlindness: number;
	readonly opacityAtFullBlindness: number;
	readonly color: RgbColor;
};

export const BLIND_RADIAL_VISION_PROFILE_DEFAULTS: BlindRadialVisionConfig = {
	fullBlindnessAt: 10,
	referenceWidth: CharacterSize.WIDTH,
	referenceHeight: CharacterSize.HEIGHT,
	centerX: CharacterSize.WIDTH / 2,
	centerY: CharacterSize.HEIGHT / 2,
	clearRadiusAtNoBlindness: 850,
	clearRadiusAtFullBlindness: 0,
	darkRadiusAtNoBlindness: 1_300,
	darkRadiusAtFullBlindness: 450,
	opacityAtNoBlindness: 0,
	opacityAtFullBlindness: 1,
	color: [0, 0, 0],
};

export const BLIND_RADIAL_VISION_CONFIGS: Readonly<Record<Exclude<BlindVisionProfileName, 'base'>, BlindRadialVisionConfig>> = {
	soft: {
		...BLIND_RADIAL_VISION_PROFILE_DEFAULTS,
		clearRadiusAtNoBlindness: 1_050,
		clearRadiusAtFullBlindness: 120,
		darkRadiusAtNoBlindness: 1_600,
		darkRadiusAtFullBlindness: 760,
		opacityAtFullBlindness: 0.85,
	},
	narrow: {
		...BLIND_RADIAL_VISION_PROFILE_DEFAULTS,
		clearRadiusAtNoBlindness: 540,
		clearRadiusAtFullBlindness: 0,
		darkRadiusAtNoBlindness: 900,
		darkRadiusAtFullBlindness: 300,
	},
	covered: {
		...BLIND_RADIAL_VISION_PROFILE_DEFAULTS,
		clearRadiusAtNoBlindness: 250,
		clearRadiusAtFullBlindness: 0,
		darkRadiusAtNoBlindness: 520,
		darkRadiusAtFullBlindness: 180,
		opacityAtNoBlindness: 0.05,
	},
};

export const EDITOR_RADIAL_VISION_PREVIEW_DEFAULTS = {
	circleRadius: 900,
	fadePercent: 600 / 900 * 100,
	colorAlpha: 1,
	color: '#000000',
} as const;

function Lerp(start: number, end: number, amount: number): number {
	return start + (end - start) * amount;
}

function IsValidVisionFrame(width: number, height: number): boolean {
	return Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0;
}

export function BuildRadialVisionLevelSettings(
	level: RadialBlindnessLevel,
	frameWidth: number,
	frameHeight: number,
): BlindfoldRadialFadeOptions | undefined {
	if (!IsValidVisionFrame(frameWidth, frameHeight) || level.opacity <= 0)
		return undefined;

	const scale = Math.max(frameWidth / CharacterSize.WIDTH, frameHeight / CharacterSize.HEIGHT);
	const radius = level.diameter / 2 * scale;
	return {
		frameWidth,
		frameHeight,
		centerX: frameWidth / 2,
		centerY: frameHeight / 2,
		startRadius: radius * (1 - level.fadePercent / 100),
		endRadius: radius,
		color: [0, 0, 0],
		colorAlpha: level.opacity,
	};
}

export function BuildConfiguredBlindRadialVisionSettings(
	blindness: number,
	frameWidth: number,
	frameHeight: number,
	config: BlindRadialVisionConfig,
): BlindfoldRadialFadeOptions | undefined {
	if (!IsValidVisionFrame(frameWidth, frameHeight) || config.fullBlindnessAt <= 0)
		return undefined;

	const strength = Clamp01(blindness / config.fullBlindnessAt);
	if (strength <= 0)
		return undefined;

	const radiusScale = Math.max(
		frameWidth / config.referenceWidth,
		frameHeight / config.referenceHeight,
	);
	const colorAlpha = Clamp01(Lerp(config.opacityAtNoBlindness, config.opacityAtFullBlindness, strength));
	if (colorAlpha <= 0)
		return undefined;

	return {
		frameWidth,
		frameHeight,
		centerX: frameWidth * (config.centerX / config.referenceWidth),
		centerY: frameHeight * (config.centerY / config.referenceHeight),
		startRadius: Lerp(config.clearRadiusAtNoBlindness, config.clearRadiusAtFullBlindness, strength) * radiusScale,
		endRadius: Lerp(config.darkRadiusAtNoBlindness, config.darkRadiusAtFullBlindness, strength) * radiusScale,
		color: config.color,
		colorAlpha,
	};
}

export function BuildBaseBlindRadialVisionSettings(
	blindness: number,
	frameWidth: number,
	frameHeight: number,
): BlindfoldRadialFadeOptions | undefined {
	if (!Number.isFinite(blindness) || blindness <= 0)
		return undefined;

	const level = Math.min(blindness, MAX_BLINDNESS_LEVEL);
	const lower = BASE_BLIND_RADIAL_VISION_LEVELS[Math.floor(level)];
	const upper = BASE_BLIND_RADIAL_VISION_LEVELS[Math.ceil(level)];
	const amount = level - Math.floor(level);
	return BuildRadialVisionLevelSettings({
		diameter: Lerp(lower.diameter, upper.diameter, amount),
		fadePercent: Lerp(lower.fadePercent, upper.fadePercent, amount),
		opacity: Lerp(lower.opacity, upper.opacity, amount),
	}, frameWidth, frameHeight);
}

export function BuildBlindRadialVisionSettings(
	blindness: number,
	frameWidth: number,
	frameHeight: number,
	profile: BlindVisionProfileName = 'base',
): BlindfoldRadialFadeOptions | undefined {
	if (profile === 'base')
		return BuildBaseBlindRadialVisionSettings(blindness, frameWidth, frameHeight);

	return BuildConfiguredBlindRadialVisionSettings(
		blindness,
		frameWidth,
		frameHeight,
		BLIND_RADIAL_VISION_CONFIGS[profile],
	);
}

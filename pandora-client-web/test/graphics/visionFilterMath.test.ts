import {
	ApplyBlindfoldRadialFadeReferencePixel,
	ApplyGrayWorldReferencePixel,
	GetGrayWorldSaturationMatrix,
	QuantizeRgbaColor,
	type BlindfoldRadialFadeOptions,
	type RgbaColor,
} from '../../src/graphics/common/blindfoldVisionMath.ts';
import {
	BLIND_RADIAL_VISION_PROFILE_DEFAULTS,
	BuildBlindRadialVisionSettings,
	BuildBaseBlindRadialVisionSettings,
	BuildConfiguredBlindRadialVisionSettings,
} from '../../src/graphics/common/visionEffectConfig.ts';

function NormalizeByteColor(color: readonly [number, number, number, number]): RgbaColor {
	return [
		color[0] / 0xFF,
		color[1] / 0xFF,
		color[2] / 0xFF,
		color[3] / 0xFF,
	];
}

function RoundMatrix(matrix: readonly number[]): number[] {
	return matrix.map((value) => Math.round(value * 1_000_000) / 1_000_000);
}

describe('Vision filter reference math', () => {
	const radialOptions: BlindfoldRadialFadeOptions = {
		frameWidth: 5,
		frameHeight: 5,
		centerX: 2.5,
		centerY: 2.5,
		startRadius: 0.75,
		endRadius: 2.75,
		color: [0, 0, 0],
		colorAlpha: 0.8,
	};

	function SourcePixel(x: number, y: number): RgbaColor {
		return NormalizeByteColor([
			32 + x * 40,
			48 + y * 36,
			80 + (x + y) * 12,
			255,
		]);
	}

	it('pins deterministic radial fade golden samples', () => {
		const samples = [
			[2, 2],
			[0, 0],
			[4, 2],
			[1, 0],
		].map(([x, y]) => ({
			at: [x, y],
			rgba: QuantizeRgbaColor(ApplyBlindfoldRadialFadeReferencePixel(
				SourcePixel(x, y),
				x + 0.5,
				y + 0.5,
				radialOptions,
			)),
		}));

		expect(samples).toEqual([
			{ at: [2, 2], rgba: [112, 120, 128, 255] },
			{ at: [0, 0], rgba: [6, 10, 16, 255] },
			{ at: [4, 2], rgba: [87, 54, 69, 255] },
			{ at: [1, 0], rgba: [24, 16, 30, 255] },
		]);
	});

	it('fades gray world smoothly from original color to gray', () => {
		const red = NormalizeByteColor([255, 0, 0, 255]);

		expect([
			QuantizeRgbaColor(ApplyGrayWorldReferencePixel(red, 0)),
			QuantizeRgbaColor(ApplyGrayWorldReferencePixel(red, 0.01)),
			QuantizeRgbaColor(ApplyGrayWorldReferencePixel(red, 0.5)),
			QuantizeRgbaColor(ApplyGrayWorldReferencePixel(red, 1)),
		]).toEqual([
			[255, 0, 0, 255],
			[253, 1, 1, 255],
			[170, 43, 43, 255],
			[85, 85, 85, 255],
		]);
	});

	it('defines a gray world matrix with linear desaturation strength', () => {
		expect(RoundMatrix(GetGrayWorldSaturationMatrix(0.01))).toEqual([
			0.993333, 0.003333, 0.003333, 0, 0,
			0.003333, 0.993333, 0.003333, 0, 0,
			0.003333, 0.003333, 0.993333, 0, 0,
			0, 0, 0, 1, 0,
		]);
	});

	it('maps base blind level to configurable radial fade settings', () => {
		expect(BuildBaseBlindRadialVisionSettings(0, 1_000, 1_500)).toBeUndefined();
		expect(BuildBaseBlindRadialVisionSettings(5, 1_000, 1_500)).toEqual({
			frameWidth: 1_000,
			frameHeight: 1_500,
			centerX: 500,
			centerY: 750,
			startRadius: 375,
			endRadius: 750,
			color: [0, 0, 0],
			colorAlpha: 0.92,
		});
		expect(BuildBaseBlindRadialVisionSettings(10, 1_000, 1_500)).toEqual({
			frameWidth: 1_000,
			frameHeight: 1_500,
			centerX: 500,
			centerY: 750,
			startRadius: 23,
			endRadius: 46,
			color: [0, 0, 0],
			colorAlpha: 1,
		});
	});

	it('interpolates fractional blindness levels and scales the radius to the room', () => {
		expect(BuildBlindRadialVisionSettings(5.5, 2_000, 3_000)).toMatchObject({
			startRadius: 675,
			endRadius: 1_350,
			colorAlpha: 0.96,
		});
		expect(BuildBlindRadialVisionSettings(9.5, 1_000, 1_500)).toMatchObject({
			startRadius: 24.5,
			endRadius: 98,
			colorAlpha: 1,
		});
	});

	it('allows an extended radial blind profile without changing the base blind effect', () => {
		expect(BuildConfiguredBlindRadialVisionSettings(5, 2_000, 3_000, {
			...BLIND_RADIAL_VISION_PROFILE_DEFAULTS,
			clearRadiusAtNoBlindness: 500,
			clearRadiusAtFullBlindness: 100,
			darkRadiusAtNoBlindness: 900,
			darkRadiusAtFullBlindness: 300,
			opacityAtFullBlindness: 0.8,
			color: [0.1, 0.2, 0.3],
		})).toEqual({
			frameWidth: 2_000,
			frameHeight: 3_000,
			centerX: 1_000,
			centerY: 1_500,
			startRadius: 600,
			endRadius: 1_200,
			color: [0.1, 0.2, 0.3],
			colorAlpha: 0.4,
		});
	});

	it('maps named asset blind vision profiles to different radial settings', () => {
		expect(BuildBlindRadialVisionSettings(10, 1_000, 1_500, 'soft')).toEqual({
			frameWidth: 1_000,
			frameHeight: 1_500,
			centerX: 500,
			centerY: 750,
			startRadius: 120,
			endRadius: 760,
			color: [0, 0, 0],
			colorAlpha: 0.85,
		});
		expect(BuildBlindRadialVisionSettings(10, 1_000, 1_500, 'narrow')).toEqual({
			frameWidth: 1_000,
			frameHeight: 1_500,
			centerX: 500,
			centerY: 750,
			startRadius: 0,
			endRadius: 300,
			color: [0, 0, 0],
			colorAlpha: 1,
		});
		expect(BuildBlindRadialVisionSettings(10, 1_000, 1_500, 'covered')).toEqual({
			frameWidth: 1_000,
			frameHeight: 1_500,
			centerX: 500,
			centerY: 750,
			startRadius: 0,
			endRadius: 180,
			color: [0, 0, 0],
			colorAlpha: 1,
		});
	});
});

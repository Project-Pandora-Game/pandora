export type RgbColor = readonly [number, number, number];
export type RgbaColor = readonly [number, number, number, number];

export type BlindfoldRadialFadeOptions = {
	frameWidth: number;
	frameHeight: number;
	centerX: number;
	centerY: number;
	startRadius: number;
	endRadius: number;
	color: RgbColor;
	colorAlpha: number;
};

export const BLINDFOLD_RADIAL_FADE_VERTEX_SHADER_SOURCE = `
in vec2 aPosition;

out vec2 vTextureCoord;
out vec2 vFrameCoord;

uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
uniform vec4 uOutputTexture;
uniform vec2 uFrameSize;
uniform mat3 uFrameMatrix;

vec4 filterVertexPosition(void)
{
	vec2 position = aPosition * uOutputFrame.zw + uOutputFrame.xy;

	position.x = position.x * (2.0 / uOutputTexture.x) - 1.0;
	position.y = position.y * (2.0 * uOutputTexture.z / uOutputTexture.y) - uOutputTexture.z;

	return vec4(position, 0.0, 1.0);
}

vec2 filterTextureCoord(void)
{
	return aPosition * (uOutputFrame.zw * uInputSize.zw);
}

void main(void)
{
	gl_Position = filterVertexPosition();
	vTextureCoord = filterTextureCoord();
	vFrameCoord = (uFrameMatrix * vec3(vTextureCoord, 1.0)).xy * uFrameSize;
}
`;

// Squaring scene-space distances in mediump can overflow at roughly 256 units.
const BLINDFOLD_RADIAL_FADE_FRAGMENT_SHADER_HEADER = `precision highp float;

in vec2 vTextureCoord;
in vec2 vFrameCoord;

out vec4 finalColor;

uniform vec2 uCenter;
uniform vec4 uColor;
uniform vec2 uRadius;

float radialFadeStrength(void)
{
	float startRadius = max(0.0, min(uRadius.x, uRadius.y));
	float endRadius = max(max(uRadius.x, uRadius.y), startRadius + 0.001);

	float fade = smoothstep(startRadius, endRadius, distance(vFrameCoord, uCenter));
	return clamp(fade * uColor.a, 0.0, 1.0);
}
`;

export const BLINDFOLD_RADIAL_FADE_FRAGMENT_SHADER_SOURCE = `${BLINDFOLD_RADIAL_FADE_FRAGMENT_SHADER_HEADER}
void main(void)
{
	float strength = radialFadeStrength();
	finalColor = vec4(clamp(uColor.rgb, vec3(0.0), vec3(1.0)) * strength, strength);
}
`;

export const BLINDFOLD_RADIAL_FADE_CONTENT_FRAGMENT_SHADER_SOURCE = `${BLINDFOLD_RADIAL_FADE_FRAGMENT_SHADER_HEADER}
uniform sampler2D uTexture;

void main(void)
{
	vec4 source = texture(uTexture, vTextureCoord);
	vec3 fadeColor = clamp(uColor.rgb, vec3(0.0), vec3(1.0)) * source.a;
	finalColor = vec4(mix(source.rgb, fadeColor, radialFadeStrength()), source.a);
}
`;

export function Clamp01(value: number): number {
	if (!Number.isFinite(value))
		return 0;
	return Math.min(1, Math.max(0, value));
}

export function SmoothStep(edge0: number, edge1: number, value: number): number {
	if (edge0 === edge1)
		return value < edge0 ? 0 : 1;

	const t = Clamp01((value - edge0) / (edge1 - edge0));
	return t * t * (3 - 2 * t);
}

export function GetBlindfoldRadialFadeStrength(pixelX: number, pixelY: number, options: Readonly<BlindfoldRadialFadeOptions>): number {
	const startRadius = Math.max(0, Math.min(options.startRadius, options.endRadius));
	const endRadius = Math.max(Math.max(options.startRadius, options.endRadius), startRadius + 0.001);
	const distance = Math.hypot(pixelX - options.centerX, pixelY - options.centerY);

	return SmoothStep(startRadius, endRadius, distance) * Clamp01(options.colorAlpha);
}

export function ApplyBlindfoldRadialFadeReferencePixel(
	source: RgbaColor,
	pixelX: number,
	pixelY: number,
	options: Readonly<BlindfoldRadialFadeOptions>,
): RgbaColor {
	const strength = GetBlindfoldRadialFadeStrength(pixelX, pixelY, options);
	const alpha = Clamp01(source[3]);
	const target = [
		Clamp01(options.color[0]) * alpha,
		Clamp01(options.color[1]) * alpha,
		Clamp01(options.color[2]) * alpha,
	] as const;

	return [
		source[0] + (target[0] - source[0]) * strength,
		source[1] + (target[1] - source[1]) * strength,
		source[2] + (target[2] - source[2]) * strength,
		source[3],
	];
}

export function ApplyGrayWorldReferencePixel(source: RgbaColor, strength: number): RgbaColor {
	const alpha = Clamp01(strength);
	const gray = (source[0] + source[1] + source[2]) / 3;

	return [
		source[0] + (gray - source[0]) * alpha,
		source[1] + (gray - source[1]) * alpha,
		source[2] + (gray - source[2]) * alpha,
		source[3],
	];
}

export function GetGrayWorldSaturationAmount(strength: number): number {
	return -Clamp01(strength);
}

export function GetGrayWorldSaturationMatrix(strength: number): readonly number[] {
	const amount = GetGrayWorldSaturationAmount(strength);
	const x = amount * 2 / 3 + 1;
	const y = (x - 1) * -0.5;

	return [
		x, y, y, 0, 0,
		y, x, y, 0, 0,
		y, y, x, 0, 0,
		0, 0, 0, 1, 0,
	];
}

export function QuantizeRgbaColor(color: RgbaColor): [number, number, number, number] {
	return [
		Math.round(Clamp01(color[0]) * 0xFF),
		Math.round(Clamp01(color[1]) * 0xFF),
		Math.round(Clamp01(color[2]) * 0xFF),
		Math.round(Clamp01(color[3]) * 0xFF),
	];
}

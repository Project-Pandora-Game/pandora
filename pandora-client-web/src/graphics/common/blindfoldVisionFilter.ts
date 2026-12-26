import {
	ColorMatrixFilter,
	Filter,
	GlProgram,
	Matrix,
	Point,
	UniformGroup,
	type Container,
	type FilterSystem,
	type RenderSurface,
	type Sprite,
	type Texture,
} from 'pixi.js';
import type { RefObject } from 'react';
import {
	BLINDFOLD_RADIAL_FADE_CONTENT_FRAGMENT_SHADER_SOURCE,
	BLINDFOLD_RADIAL_FADE_FRAGMENT_SHADER_SOURCE,
	BLINDFOLD_RADIAL_FADE_VERTEX_SHADER_SOURCE,
	Clamp01,
	GetGrayWorldSaturationAmount,
	type BlindfoldRadialFadeOptions,
} from './blindfoldVisionMath.ts';

export class BlindfoldRadialFadeFilter extends Filter {
	private readonly _center = new Point();
	private readonly _options: BlindfoldRadialFadeOptions;
	private readonly _sprite: RefObject<Sprite | null>;
	private readonly _headAnchors: ReadonlySet<Container> | undefined;
	private readonly _uniforms: UniformGroup<{
		uFrameSize: {
			value: Float32Array;
			type: 'vec2<f32>';
		};
		uFrameMatrix: {
			value: Matrix;
			type: 'mat3x3<f32>';
		};
		uCenter: {
			value: Float32Array;
			type: 'vec2<f32>';
		};
		uColor: {
			value: Float32Array;
			type: 'vec4<f32>';
		};
		uRadius: {
			value: Float32Array;
			type: 'vec2<f32>';
		};
	}>;

	constructor(
		options: BlindfoldRadialFadeOptions,
		sprite: RefObject<Sprite | null>,
		headAnchors: ReadonlySet<Container> | undefined,
		fadeContent = false,
	) {
		const uniforms = new UniformGroup({
			uFrameSize: { value: new Float32Array(2), type: 'vec2<f32>' },
			uFrameMatrix: { value: new Matrix(), type: 'mat3x3<f32>' },
			uCenter: { value: new Float32Array(2), type: 'vec2<f32>' },
			uColor: { value: new Float32Array(4), type: 'vec4<f32>' },
			uRadius: { value: new Float32Array(2), type: 'vec2<f32>' },
		});

		super({
			glProgram: GlProgram.from({
				vertex: BLINDFOLD_RADIAL_FADE_VERTEX_SHADER_SOURCE,
				fragment: fadeContent ? BLINDFOLD_RADIAL_FADE_CONTENT_FRAGMENT_SHADER_SOURCE : BLINDFOLD_RADIAL_FADE_FRAGMENT_SHADER_SOURCE,
				name: 'blindfold-radial-fade-filter',
			}),
			resources: {
				blindfoldUniforms: uniforms,
			},
			resolution: 'inherit',
		});

		this._uniforms = uniforms;
		this._options = options;
		this._sprite = sprite;
		this._headAnchors = headAnchors;
		this._setOptions(options);
	}

	private _setOptions(options: BlindfoldRadialFadeOptions): void {
		this._uniforms.uniforms.uFrameSize[0] = options.frameWidth;
		this._uniforms.uniforms.uFrameSize[1] = options.frameHeight;
		this._uniforms.uniforms.uCenter[0] = options.centerX;
		this._uniforms.uniforms.uCenter[1] = options.centerY;
		this._uniforms.uniforms.uColor[0] = Clamp01(options.color[0]);
		this._uniforms.uniforms.uColor[1] = Clamp01(options.color[1]);
		this._uniforms.uniforms.uColor[2] = Clamp01(options.color[2]);
		this._uniforms.uniforms.uColor[3] = Clamp01(options.colorAlpha);
		this._uniforms.uniforms.uRadius[0] = options.startRadius;
		this._uniforms.uniforms.uRadius[1] = options.endRadius;
	}

	public override apply(filterManager: FilterSystem, input: Texture, output: RenderSurface, clearMode: boolean): void {
		const sprite = this._sprite.current;
		if (sprite == null)
			return;

		const { uFrameMatrix, uCenter } = this._uniforms.uniforms;
		filterManager.calculateSpriteMatrix(uFrameMatrix, sprite);

		const { centerX, centerY, frameWidth, frameHeight } = this._options;
		uCenter[0] = centerX;
		uCenter[1] = centerY;
		if (this._headAnchors != null) {
			for (const anchor of this._headAnchors) {
				if (anchor.parent == null)
					continue;

				// Sprite-local coordinates are in white-texture units. Convert back to scene units.
				sprite.toLocal(anchor.position, anchor.parent, this._center);
				uCenter[0] = this._center.x * frameWidth / sprite.texture.orig.width;
				uCenter[1] = this._center.y * frameHeight / sprite.texture.orig.height;
			}
		}

		this._uniforms.update();
		filterManager.applyFilter(this, input, output, clearMode);
	}
}

export function CreateGrayWorldFilter(strength: number): ColorMatrixFilter | undefined {
	const grayWorld = Clamp01(strength);
	if (grayWorld <= 0)
		return undefined;

	const filter = new ColorMatrixFilter({ resolution: 'inherit' });
	filter.saturate(GetGrayWorldSaturationAmount(grayWorld), false);
	return filter;
}

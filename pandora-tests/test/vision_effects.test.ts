import { expect, test } from '@playwright/test';
import {
	ApplyBlindfoldRadialFadeReferencePixel,
	BLINDFOLD_RADIAL_FADE_FRAGMENT_SHADER_SOURCE,
	QuantizeRgbaColor,
	type BlindfoldRadialFadeOptions,
	type RgbaColor,
} from 'pandora-client-web/src/graphics/common/blindfoldVisionMath.ts';

const WIDTH = 5;
const HEIGHT = 5;

const RADIAL_OPTIONS: BlindfoldRadialFadeOptions = {
	frameWidth: WIDTH,
	frameHeight: HEIGHT,
	centerX: 2.5,
	centerY: 2.5,
	startRadius: 0.75,
	endRadius: 2.75,
	color: [0, 0, 0],
	colorAlpha: 0.8,
};

const LARGE_RADIAL_OPTIONS: BlindfoldRadialFadeOptions = {
	...RADIAL_OPTIONS,
	frameWidth: 3_000,
	frameHeight: 3_000,
	centerX: 1_500,
	centerY: 1_500,
	startRadius: 1_500,
	endRadius: 1_500,
	colorAlpha: 1,
};

function SourcePixels(): number[] {
	const pixels: number[] = [];

	for (let y = 0; y < HEIGHT; y++) {
		for (let x = 0; x < WIDTH; x++) {
			pixels.push(
				32 + x * 40,
				48 + y * 36,
				80 + (x + y) * 12,
				255,
			);
		}
	}

	return pixels;
}

function NormalizePixel(pixels: readonly number[], x: number, y: number): RgbaColor {
	const offset = (y * WIDTH + x) * 4;
	return [
		pixels[offset] / 0xFF,
		pixels[offset + 1] / 0xFF,
		pixels[offset + 2] / 0xFF,
		pixels[offset + 3] / 0xFF,
	];
}

function ReferencePixels(sourcePixels: readonly number[], options: BlindfoldRadialFadeOptions): number[] {
	const pixels: number[] = [];

	for (let y = 0; y < HEIGHT; y++) {
		for (let x = 0; x < WIDTH; x++) {
			pixels.push(...QuantizeRgbaColor(ApplyBlindfoldRadialFadeReferencePixel(
				NormalizePixel(sourcePixels, x, y),
				(x + 0.5) * options.frameWidth / WIDTH,
				(y + 0.5) * options.frameHeight / HEIGHT,
				options,
			)));
		}
	}

	return pixels;
}

function PixelAt(pixels: readonly number[], x: number, y: number): [number, number, number, number] {
	const offset = (y * WIDTH + x) * 4;
	return [
		pixels[offset],
		pixels[offset + 1],
		pixels[offset + 2],
		pixels[offset + 3],
	];
}

function ExpectPixelsClose(actual: readonly number[], expected: readonly number[], tolerance: number): void {
	expect(actual.length).toBe(expected.length);

	const mismatches: string[] = [];
	for (let i = 0; i < actual.length; i++) {
		const delta = Math.abs(actual[i] - expected[i]);
		if (delta > tolerance) {
			const channel = i % 4;
			const pixel = Math.floor(i / 4);
			const x = pixel % WIDTH;
			const y = Math.floor(pixel / WIDTH);
			mismatches.push(`(${x}, ${y}) channel ${channel}: actual=${actual[i]} expected=${expected[i]} delta=${delta}`);
		}
	}

	expect(mismatches).toEqual([]);
}

for (const [name, options, goldenSamples] of [
	['with a gradual fade', RADIAL_OPTIONS, [
		[112, 120, 128, 255],
		[6, 10, 16, 255],
		[87, 54, 69, 255],
		[24, 16, 30, 255],
	]],
	['at a 3000-unit diameter with a sharp edge', LARGE_RADIAL_OPTIONS, [
		[112, 120, 128, 255],
		[0, 0, 0, 255],
		[192, 120, 152, 255],
		[72, 48, 92, 255],
	]],
] as const) {
	test(`radial blindfold fragment shader matches the CPU golden ${name}`, async ({ page }) => {
		const sourcePixels = SourcePixels();
		const expectedPixels = ReferencePixels(sourcePixels, options);

		expect([
			PixelAt(expectedPixels, 2, 2),
			PixelAt(expectedPixels, 0, 0),
			PixelAt(expectedPixels, 4, 2),
			PixelAt(expectedPixels, 1, 0),
		]).toEqual(goldenSamples);

		await page.setContent(`<canvas id="shader" width="${WIDTH}" height="${HEIGHT}"></canvas>`);

		const actualPixels = await page.evaluate((payload) => {
			const canvas = document.querySelector<HTMLCanvasElement>('#shader');
			if (canvas == null)
				throw new Error('Missing shader canvas');

			const gl = canvas.getContext('webgl2', {
				alpha: true,
				antialias: false,
				depth: false,
				premultipliedAlpha: false,
				preserveDrawingBuffer: true,
				stencil: false,
			});
			if (gl == null)
				throw new Error('WebGL2 is unavailable');
			const glContext = gl;

			const vertexShaderSource = `#version 300 es
precision highp float;

in vec2 aPosition;
out vec2 vTextureCoord;
out vec2 vFrameCoord;

uniform vec2 uFrameSize;

void main(void)
{
	vTextureCoord = (aPosition + vec2(1.0)) * 0.5;
	vFrameCoord = vTextureCoord * uFrameSize;
	gl_Position = vec4(aPosition, 0.0, 1.0);
}
`;
			const passthroughFragmentShaderSource = `#version 300 es
precision highp float;

in vec2 vTextureCoord;

out vec4 finalColor;

uniform sampler2D uTexture;

void main(void)
{
	finalColor = texture(uTexture, vTextureCoord);
}
`;
			const fragmentShaderSource = `#version 300 es
${payload.fragmentShaderSource}`;

			function compileShader(renderer: WebGL2RenderingContext, type: number, source: string): WebGLShader {
				const shader = renderer.createShader(type);
				if (shader == null)
					throw new Error('Unable to create shader');

				renderer.shaderSource(shader, source);
				renderer.compileShader(shader);

				if (!renderer.getShaderParameter(shader, renderer.COMPILE_STATUS)) {
					throw new Error(renderer.getShaderInfoLog(shader) ?? 'Unknown shader compile error');
				}

				return shader;
			}

			function createProgram(fragmentSource: string): WebGLProgram {
				const linkedProgram = glContext.createProgram();
				if (linkedProgram == null)
					throw new Error('Unable to create shader program');

				glContext.attachShader(linkedProgram, compileShader(glContext, glContext.VERTEX_SHADER, vertexShaderSource));
				glContext.attachShader(linkedProgram, compileShader(glContext, glContext.FRAGMENT_SHADER, fragmentSource));
				glContext.linkProgram(linkedProgram);

				if (!glContext.getProgramParameter(linkedProgram, glContext.LINK_STATUS)) {
					throw new Error(glContext.getProgramInfoLog(linkedProgram) ?? 'Unknown shader link error');
				}

				return linkedProgram;
			}

			const passthroughProgram = createProgram(passthroughFragmentShaderSource);
			const program = createProgram(fragmentShaderSource);

			const vertexBuffer = glContext.createBuffer();
			const vertices = new Float32Array([
				-1, -1,
				1, -1,
				-1, 1,
				1, 1,
			]);

			function bindQuad(targetProgram: WebGLProgram): void {
				glContext.bindBuffer(glContext.ARRAY_BUFFER, vertexBuffer);
				glContext.bufferData(glContext.ARRAY_BUFFER, vertices, glContext.STATIC_DRAW);

				const positionLocation = glContext.getAttribLocation(targetProgram, 'aPosition');
				glContext.enableVertexAttribArray(positionLocation);
				glContext.vertexAttribPointer(positionLocation, 2, glContext.FLOAT, false, 0, 0);

				glContext.uniform2f(glContext.getUniformLocation(targetProgram, 'uFrameSize'), payload.options.frameWidth, payload.options.frameHeight);
			}

			const texture = glContext.createTexture();
			glContext.activeTexture(glContext.TEXTURE0);
			glContext.bindTexture(glContext.TEXTURE_2D, texture);
			glContext.pixelStorei(glContext.UNPACK_ALIGNMENT, 1);
			glContext.texParameteri(glContext.TEXTURE_2D, glContext.TEXTURE_MIN_FILTER, glContext.NEAREST);
			glContext.texParameteri(glContext.TEXTURE_2D, glContext.TEXTURE_MAG_FILTER, glContext.NEAREST);
			glContext.texParameteri(glContext.TEXTURE_2D, glContext.TEXTURE_WRAP_S, glContext.CLAMP_TO_EDGE);
			glContext.texParameteri(glContext.TEXTURE_2D, glContext.TEXTURE_WRAP_T, glContext.CLAMP_TO_EDGE);
			glContext.texImage2D(
				glContext.TEXTURE_2D,
				0,
				glContext.RGBA,
				payload.width,
				payload.height,
				0,
				glContext.RGBA,
				glContext.UNSIGNED_BYTE,
				new Uint8Array(payload.sourcePixels),
			);

			glContext.viewport(0, 0, payload.width, payload.height);
			glContext.clearColor(0, 0, 0, 0);
			glContext.clear(glContext.COLOR_BUFFER_BIT);

			glContext.useProgram(passthroughProgram);
			bindQuad(passthroughProgram);
			glContext.uniform1i(glContext.getUniformLocation(passthroughProgram, 'uTexture'), 0);
			glContext.disable(glContext.BLEND);
			glContext.drawArrays(glContext.TRIANGLE_STRIP, 0, 4);

			glContext.useProgram(program);
			bindQuad(program);
			glContext.enable(glContext.BLEND);
			glContext.blendFunc(glContext.ONE, glContext.ONE_MINUS_SRC_ALPHA);
			glContext.uniform2f(glContext.getUniformLocation(program, 'uCenter'), payload.options.centerX, payload.options.centerY);
			glContext.uniform4f(
				glContext.getUniformLocation(program, 'uColor'),
				payload.options.color[0],
				payload.options.color[1],
				payload.options.color[2],
				payload.options.colorAlpha,
			);
			glContext.uniform2f(glContext.getUniformLocation(program, 'uRadius'), payload.options.startRadius, payload.options.endRadius);
			glContext.drawArrays(glContext.TRIANGLE_STRIP, 0, 4);

			const readback = new Uint8Array(payload.width * payload.height * 4);
			glContext.readPixels(0, 0, payload.width, payload.height, glContext.RGBA, glContext.UNSIGNED_BYTE, readback);

			return [...readback];
		}, {
			width: WIDTH,
			height: HEIGHT,
			sourcePixels,
			options,
			fragmentShaderSource: BLINDFOLD_RADIAL_FADE_FRAGMENT_SHADER_SOURCE,
		});

		ExpectPixelsClose(actualPixels, expectedPixels, 1);
	});
}

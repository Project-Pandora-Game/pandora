import type { HexColorString } from 'pandora-common';
import { ReactElement, useId } from 'react';
import { CopyToClipboardButton } from '../../../common/clipboard.tsx';
import { Checkbox } from '../../../common/userInteraction/checkbox.tsx';
import { NumberInput } from '../../../common/userInteraction/input/numberInput.tsx';
import { Button } from '../../../components/common/button/button.tsx';
import { Column, Row } from '../../../components/common/container/container.tsx';
import { ColorInput } from '../../../components/common/colorInput/colorInput.tsx';
import { MAX_BLINDNESS_LEVEL, type RadialBlindnessLevel } from '../../../graphics/common/visionEffectConfig.ts';
import { useObservable } from '../../../observable.ts';
import { EDITOR_VISION_EFFECT_DEFAULTS, type EditorVisionEffectSettings } from '../../editor.tsx';
import { MAX_BLINDNESS_DIAMETER } from '../../editorBlindnessComparison.ts';
import { useEditor } from '../../editorContextProvider.tsx';

const BLINDNESS_MODES = [
	{ mode: 'manual', label: 'Manual' },
	{ mode: 'classic', label: 'Classic' },
	{ mode: 'radial', label: 'Radial' },
] as const;

export function EffectsUI(): ReactElement {
	const editor = useEditor();
	const settings = useObservable(editor.visionEffectSettings);
	const { comparison } = settings;
	const { level, levels } = comparison;

	const set = <TKey extends keyof EditorVisionEffectSettings>(key: TKey, value: EditorVisionEffectSettings[TKey]) => {
		editor.setVisionEffectSettings({ [key]: value });
	};

	return (
		<Column padding='medium' gap='medium'>
			<Row alignY='center'>
				<Checkbox
					id='editor-effect-keep-avatar-visible'
					checked={ settings.keepAvatarVisible }
					onChange={ (checked) => set('keepAvatarVisible', checked) }
				/>
				<label htmlFor='editor-effect-keep-avatar-visible'>Keep my avatar visible</label>
			</Row>
			<fieldset>
				<legend>Blindness preview</legend>
				<Column gap='medium'>
					<Row gap='small' wrap>
						{ BLINDNESS_MODES.map(({ mode, label }) => (
							<Button
								key={ mode }
								aria-pressed={ comparison.mode === mode }
								theme={ comparison.mode === mode ? 'defaultActive' : 'default' }
								onClick={ () => set('comparison', { ...comparison, mode }) }
							>
								{ label }
							</Button>
						)) }
					</Row>
					{ comparison.mode === 'manual' ? (
						<EffectNumberInput
							label='Blindness'
							value={ settings.blindness }
							min={ 0 }
							max={ MAX_BLINDNESS_LEVEL }
							step={ 0.1 }
							onChange={ (value) => set('blindness', value) }
						/>
					) : (
						<EffectNumberInput
							label='Blindness level'
							value={ level }
							min={ 0 }
							max={ MAX_BLINDNESS_LEVEL }
							step={ 1 }
							onChange={ (value) => set('comparison', { ...comparison, level: Math.round(value) }) }
						/>
					) }
					{ comparison.mode === 'radial' && (level === 0 ? (
						<span>Level 0 has no blindness.</span>
					) : (
						<>
							<RadialEffectControls
								key={ level }
								settings={ levels[level] }
								previous={ levels[level - 1] }
								next={ levels[level + 1] }
								onChange={ (changes) => set('comparison', {
									...comparison,
									levels: levels.map((entry, index) => index === level ? { ...entry, ...changes } : entry),
								}) }
							/>
							<span>Diameter cannot grow and opacity cannot drop at higher levels.</span>
						</>
					)) }
					{ comparison.mode === 'radial' ? (
						<Row>
							<CopyToClipboardButton
								buttonText='Copy radial curve'
								text={ `[\n${levels.map(({ diameter, fadePercent, opacity }, index) =>
									`\t{ diameter: ${diameter}, fadePercent: ${fadePercent}, opacity: ${opacity} }, // ${index}`).join('\n')}\n]` }
							/>
						</Row>
					) : null }
				</Column>
			</fieldset>

			{ comparison.mode === 'manual' ? (
				<fieldset>
					<legend>Radial blindfold effect</legend>
					<Column gap='medium'>
						<Row alignY='center'>
							<Checkbox
								id='editor-effect-radius-enabled'
								checked={ settings.radiusEnabled }
								onChange={ (checked) => set('radiusEnabled', checked) }
							/>
							<label htmlFor='editor-effect-radius-enabled'>Enable radial fade</label>
						</Row>
						<RadialEffectControls
							settings={ { diameter: settings.circleRadius * 2, fadePercent: settings.fadePercent, opacity: settings.radiusAlpha } }
							onChange={ ({ diameter, fadePercent, opacity }) => editor.setVisionEffectSettings({
								circleRadius: diameter == null ? settings.circleRadius : diameter / 2,
								fadePercent: fadePercent ?? settings.fadePercent,
								radiusAlpha: opacity ?? settings.radiusAlpha,
							}) }
						/>
						<Row alignY='center'>
							<span>Fade color</span>
							<ColorInput
								title='Radial blindfold fade color'
								initialValue={ settings.radiusColor }
								onChange={ (value: HexColorString) => set('radiusColor', value) }
								throttle={ 30 }
							/>
						</Row>
					</Column>
				</fieldset>
			) : null }

			<fieldset>
				<legend>Other preview effects</legend>
				<Column gap='medium'>
					<EffectNumberInput
						label='Blur'
						value={ settings.blur }
						min={ 0 }
						max={ 16 }
						step={ 0.1 }
						onChange={ (value) => set('blur', value) }
					/>
					<EffectNumberInput
						label='Gray world strength'
						value={ settings.grayWorld }
						min={ 0 }
						max={ 1 }
						step={ 0.01 }
						onChange={ (value) => set('grayWorld', value) }
					/>
				</Column>
			</fieldset>

			<Row>
				<Button onClick={ () => editor.visionEffectSettings.value = { ...EDITOR_VISION_EFFECT_DEFAULTS } }>
					Reset effect preview
				</Button>
			</Row>
		</Column>
	);
}

function RadialEffectControls({ settings, previous, next, onChange }: {
	settings: RadialBlindnessLevel;
	previous?: RadialBlindnessLevel;
	next?: RadialBlindnessLevel;
	onChange: (changes: Partial<RadialBlindnessLevel>) => void;
}): ReactElement {
	return (
		<>
			<EffectNumberInput
				label='Circle diameter'
				value={ settings.diameter }
				min={ next?.diameter ?? 0 }
				max={ previous?.diameter ?? MAX_BLINDNESS_DIAMETER }
				step={ 2 }
				onChange={ (diameter) => onChange({ diameter }) }
			/>
			<EffectNumberInput
				label='Fade width (%)'
				value={ Math.round(settings.fadePercent * 100) / 100 }
				min={ 0 }
				max={ 100 }
				step={ 1 }
				onChange={ (fadePercent) => onChange({ fadePercent }) }
			/>
			<EffectNumberInput
				label='Color opacity'
				value={ settings.opacity }
				min={ previous?.opacity ?? 0 }
				max={ next?.opacity ?? 1 }
				step={ 0.01 }
				onChange={ (opacity) => onChange({ opacity }) }
			/>
		</>
	);
}

function EffectNumberInput({ label, value, min, max, step, onChange }: {
	label: string;
	value: number;
	min: number;
	max: number;
	step: number;
	onChange: (value: number) => void;
}): ReactElement {
	const id = useId();

	return (
		<Row alignY='center'>
			<label htmlFor={ id }>{ label }</label>
			<NumberInput
				id={ id }
				value={ value }
				min={ min }
				max={ max }
				step={ step }
				onChange={ onChange }
			/>
			<NumberInput
				aria-label={ `${label} slider` }
				value={ value }
				min={ min }
				max={ max }
				step={ step }
				onChange={ onChange }
				rangeSlider
			/>
			<span className='font-tabular'>{ Number.isInteger(value) ? value : value.toFixed(2) }</span>
		</Row>
	);
}

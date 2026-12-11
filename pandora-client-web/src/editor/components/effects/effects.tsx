import { CharacterSize, type HexColorString } from 'pandora-common';
import { ReactElement, useId } from 'react';
import { Checkbox } from '../../../common/userInteraction/checkbox.tsx';
import { NumberInput } from '../../../common/userInteraction/input/numberInput.tsx';
import { Button } from '../../../components/common/button/button.tsx';
import { Column, Row } from '../../../components/common/container/container.tsx';
import { ColorInput } from '../../../components/common/colorInput/colorInput.tsx';
import { MAX_BLINDNESS_LEVEL, type RadialBlindnessLevel } from '../../../graphics/common/visionEffectConfig.ts';
import { useObservable } from '../../../observable.ts';
import { EDITOR_VISION_EFFECT_DEFAULTS, type EditorVisionEffectSettings } from '../../editor.tsx';
import { useEditor } from '../../editorContextProvider.tsx';

export function EffectsUI(): ReactElement {
	const editor = useEditor();
	const settings = useObservable(editor.visionEffectSettings);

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

			<EffectNumberInput
				label='Blindness'
				value={ settings.blindness }
				min={ 0 }
				max={ MAX_BLINDNESS_LEVEL }
				step={ 0.1 }
				onChange={ (value) => set('blindness', value) }
			/>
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

function RadialEffectControls({ settings, onChange }: {
	settings: RadialBlindnessLevel;
	onChange: (changes: Partial<RadialBlindnessLevel>) => void;
}): ReactElement {
	return (
		<>
			<EffectNumberInput
				label='Circle diameter'
				value={ settings.diameter }
				min={ 0 }
				max={ CharacterSize.HEIGHT * 2 }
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
				min={ 0 }
				max={ 1 }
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

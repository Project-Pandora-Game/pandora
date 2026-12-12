import { CharacterSize } from 'pandora-common';
import { ReactElement, useContext, useMemo } from 'react';
import { useAssetManager } from '../../../assets/assetManager.tsx';
import { Container } from '../../../graphics/baseComponents/container.ts';
import { BlindfoldVisionAnchorContext } from '../../../graphics/common/blindfoldVisionOverlay.tsx';
import { CHARACTER_PIVOT_POSITION } from '../../../graphics/graphicsCharacter.tsx';
import { useRoomCharacterOffsets } from '../../../graphics/room/roomCharacterPosition.ts';
import { useObservable } from '../../../observable.ts';
import { PreviewCutterRectangle } from '../../components/previewCutter/previewCutter.tsx';
import { useEditor } from '../../editorContextProvider.tsx';
import { DraggableBone } from '../draggable.tsx';
import { EDITOR_LAYER_Z_INDEX_EXTRA } from '../layer/editorLayer.tsx';
import { EditorResultGraphicsCharacterLayerBuilder } from '../layer/index.ts';
import { useEditorCharacterState } from './appearanceEditor.ts';
import { GraphicsCharacterEditor, type GraphicsCharacterEditorProps } from './editorCharacter.tsx';

const PREVIEW_CENTER = { x: CharacterSize.WIDTH / 2, y: CharacterSize.HEIGHT / 2 };

export function ResultCharacter(props: Omit<GraphicsCharacterEditorProps, 'layerBuilder'>): ReactElement {
	const editor = useEditor();
	const editorCharacterState = useEditorCharacterState();
	const assetManager = useAssetManager();
	const bones = useMemo(() => assetManager.getAllBones(), [assetManager]);
	const showBones = useObservable(editor.showBones);
	const visionAnchor = useContext(BlindfoldVisionAnchorContext);
	const { baseScale, pivot, rotationAngle } = useRoomCharacterOffsets(editorCharacterState);
	const view = editorCharacterState.actualPose.view;
	const previewTransform = useMemo((): Partial<GraphicsCharacterEditorProps> => {
		if (visionAnchor == null)
			return {};

		// Apply the room pose offset around the feet, then rotate around the preview center.
		return {
			position: PREVIEW_CENTER,
			pivot: { x: pivot.x, y: pivot.y + (PREVIEW_CENTER.y - CHARACTER_PIVOT_POSITION.y) / baseScale },
			scale: { x: view === 'back' ? -baseScale : baseScale, y: baseScale },
			angle: rotationAngle,
		};
	}, [visionAnchor, baseScale, pivot, rotationAngle, view]);

	return (
		<GraphicsCharacterEditor { ...props } { ...previewTransform } layerBuilder={ EditorResultGraphicsCharacterLayerBuilder }>
			{ showBones ? (
				<Container zIndex={ EDITOR_LAYER_Z_INDEX_EXTRA }>
					{
						bones
							.filter((b) => b.x !== 0 && b.y !== 0)
							.map((b) => (
								<DraggableBone
									key={ b.name }
									type='result'
									character={ editor.character }
									characterState={ editorCharacterState }
									definition={ b }
								/>
							))
					}
				</Container>
			) : null }
			<Container zIndex={ EDITOR_LAYER_Z_INDEX_EXTRA }>
				<PreviewCutterRectangle />
			</Container>
		</GraphicsCharacterEditor>
	);
}

import { describe, expect, it } from '@jest/globals';
import { CreateAssetPropertiesResult, MergeAssetProperties } from '../../src/index.ts';

describe('Asset properties', () => {
	it('merges blind vision profile by priority', () => {
		let properties = CreateAssetPropertiesResult();

		properties = MergeAssetProperties(properties, {
			effects: {
				blind: 5,
			},
			vision: {
				blind: {
					profile: 'soft',
					priority: 1,
				},
			},
		});

		properties = MergeAssetProperties(properties, {
			effects: {
				blind: 3,
			},
			vision: {
				blind: {
					profile: 'narrow',
					priority: 0,
				},
			},
		});

		expect(properties.effects.blind).toBe(8);
		expect(properties.vision.blind).toEqual({
			profile: 'soft',
			priority: 1,
		});
	});

	it('lets equal-priority blind vision profiles override later in merge order', () => {
		let properties = CreateAssetPropertiesResult();

		properties = MergeAssetProperties(properties, {
			vision: {
				blind: {
					profile: 'soft',
				},
			},
		});

		properties = MergeAssetProperties(properties, {
			vision: {
				blind: {
					profile: 'covered',
				},
			},
		});

		expect(properties.vision.blind).toEqual({
			profile: 'covered',
		});
	});
});

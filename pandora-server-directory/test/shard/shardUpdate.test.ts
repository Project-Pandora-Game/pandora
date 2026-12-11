import { afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Assert, CreateManuallyResolvedPromise } from 'pandora-common';
import type { IDirectoryShardUpdate } from 'pandora-common/networking/api/directory_shard';
import { ShardManager } from '../../src/shard/shardManager.ts';
import { TestMockDb, TestMockShard } from '../utils.ts';

describe('Shard updates', () => {
	const ids = new Set<string>();

	beforeAll(async () => {
		await TestMockDb();
	});

	beforeEach(() => {
		jest.useFakeTimers();
	});

	afterEach(async () => {
		try {
			for (const id of ids) {
				await ShardManager.deleteShard(id);
			}
			ids.clear();
		} finally {
			jest.useRealTimers();
		}
	});

	async function createShard(receive: (update: Partial<IDirectoryShardUpdate>) => Promise<void>, id?: string) {
		const result = await TestMockShard({
			id,
			messageHandler: {
				// @ts-expect-error: These tests handle only the update message.
				onMessage: async (messageType, message) => {
					Assert(messageType === 'update');
					await receive(message as Partial<IDirectoryShardUpdate>);
					return {};
				},
			},
		});
		ids.add(result.shard.id);
		return result.shard;
	}

	it('retries a timed-out update even when nothing else schedules a send', async () => {
		const firstApplied = CreateManuallyResolvedPromise<void>();
		const received: Partial<IDirectoryShardUpdate>[] = [];
		const shard = await createShard(async (update) => {
			received.push(update);
			await firstApplied.promise;
		});

		const first = shard.update('spaces');
		await jest.advanceTimersByTimeAsync(10_100);
		expect(received).toEqual([{ spaces: [] }]);

		await jest.advanceTimersByTimeAsync(1_000);
		expect(received).toEqual([{ spaces: [] }, { spaces: [] }]);

		// The first send finishes at 12 seconds, after its acknowledgement deadline.
		await jest.advanceTimersByTimeAsync(1_000);
		firstApplied.resolve();
		await first;

		const later = shard.update('characters');
		await jest.advanceTimersByTimeAsync(100);
		await later;
		expect(received.at(-1)).toEqual({ characters: [] });
	});

	it('includes newer queued changes on retry and waits for their acknowledgement', async () => {
		const firstApplied = CreateManuallyResolvedPromise<void>();
		const received: Partial<IDirectoryShardUpdate>[] = [];
		const shard = await createShard(async (update) => {
			received.push(update);
			await firstApplied.promise;
		});

		const first = shard.update('spaces');
		await jest.advanceTimersByTimeAsync(100);
		const second = shard.update('characters');
		await jest.advanceTimersByTimeAsync(11_000);
		expect(received).toEqual([{ spaces: [] }, { spaces: [], characters: [] }]);

		firstApplied.resolve();
		await Promise.all([first, second]);
	});

	it('rejects callers after three missed acknowledgements and permits a later update', async () => {
		const firstApplied = CreateManuallyResolvedPromise<void>();
		const received: Partial<IDirectoryShardUpdate>[] = [];
		const shard = await createShard(async (update) => {
			received.push(update);
			await firstApplied.promise;
		});

		const rejected = expect(shard.update('spaces')).rejects.toThrow('Shard update failed after retries');
		await jest.advanceTimersByTimeAsync(60_000);
		await rejected;
		expect(received).toHaveLength(3);

		firstApplied.resolve();
		const later = shard.update('characters');
		await jest.advanceTimersByTimeAsync(100);
		await later;
		expect(received.at(-1)).toEqual({ spaces: [], characters: [] });
	});

	it('replaces an in-flight connection and ignores the old acknowledgement', async () => {
		const oldAck = CreateManuallyResolvedPromise<void>();
		const newAck = CreateManuallyResolvedPromise<void>();
		const shard = await createShard(() => oldAck.promise);
		const interrupted = expect(shard.update('spaces')).rejects.toThrow('Shard connection replaced');
		await jest.advanceTimersByTimeAsync(100);

		expect(await createShard(() => newAck.promise, shard.id)).toBe(shard);
		await interrupted;
		const onNewUpdate = jest.fn();
		const updated = shard.update('characters').then(onNewUpdate);
		await jest.advanceTimersByTimeAsync(100);

		oldAck.resolve();
		await jest.advanceTimersByTimeAsync(0);
		expect(onNewUpdate).not.toHaveBeenCalled();

		newAck.resolve();
		await updated;
		expect(onNewUpdate).toHaveBeenCalledTimes(1);
	});

	it('rejects all waiting updates when the shard is deleted', async () => {
		const oldAck = CreateManuallyResolvedPromise<void>();
		const receive = jest.fn(() => oldAck.promise);
		const shard = await createShard(receive);
		const active = expect(shard.update('spaces')).rejects.toThrow('Shard deleted');
		await jest.advanceTimersByTimeAsync(100);
		const queued = expect(shard.update('characters')).rejects.toThrow('Shard deleted');

		await ShardManager.deleteShard(shard.id);
		await Promise.all([active, queued]);
		oldAck.resolve();
		await jest.advanceTimersByTimeAsync(60_000);
		expect(receive).toHaveBeenCalledTimes(1);
	});
});

import { Worker } from 'node:worker_threads';
import { CreateManuallyResolvedPromise, type LogLevel, type Logger, type ManuallyResolvedPromise } from 'pandora-common';
import type { JsonDiffInput, JsonDiffRequest, JsonDiffResult } from './jsonDiffWorker.ts';

type FormatDiff = (input: JsonDiffInput) => Promise<string>;

let formatDiff: FormatDiff | undefined;

/** Format the diff independently of the load or save that produced it. */
export function LogJsonDiff(logger: Logger, level: LogLevel, message: string, input: JsonDiffInput): void {
	void FormatJsonDiff(input).then(
		(diff) => logger.logMessage(level, [message, diff]),
		(error: unknown) => logger.warning(message.trimEnd(), 'Failed to format JSON diff:', error),
	);
}

async function FormatJsonDiff(input: JsonDiffInput): Promise<string> {
	formatDiff ??= CreateFormatter();
	return formatDiff(input);
}

function CreateFormatter(): FormatDiff {
	// Reuse one worker for all diff requests in this shard.
	const worker = new Worker(new URL('./jsonDiffWorker.js', import.meta.url));
	const pending = new Map<number, ManuallyResolvedPromise<string>>();
	let nextId = 0;

	worker.on('message', (result: JsonDiffResult) => {
		const request = pending.get(result.id);
		pending.delete(result.id);
		if ('diff' in result) {
			request?.resolve(result.diff);
		} else {
			request?.reject(new Error(result.error));
		}
		if (pending.size === 0) {
			worker.unref();
		}
	});

	worker.on('error', rejectPending);
	worker.on('exit', (code) => rejectPending(new Error(`JSON diff worker exited with code ${code}`)));

	function rejectPending(error: Error): void {
		if (formatDiff === submit) {
			formatDiff = undefined;
		}
		for (const request of pending.values()) {
			request.reject(error);
		}
		pending.clear();
	}

	function submit(input: JsonDiffInput): Promise<string> {
		const message: JsonDiffRequest = { before: input.before, after: input.after, id: nextId++ };
		const request = CreateManuallyResolvedPromise<string>();
		pending.set(message.id, request);
		worker.ref();
		try {
			worker.postMessage(message);
		} catch (error) {
			pending.delete(message.id);
			if (pending.size === 0) {
				worker.unref();
			}
			request.reject(error);
		}
		return request.promise;
	}

	return submit;
}

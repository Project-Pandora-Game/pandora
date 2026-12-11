import { parentPort } from 'node:worker_threads';
import { diffString } from 'json-diff';
import { AnyToString } from 'pandora-common';

export type JsonDiffInput = {
	before: unknown;
	after: unknown;
};

export type JsonDiffRequest = JsonDiffInput & { id: number; };
export type JsonDiffResult = { id: number; } & ({ diff: string; } | { error: string; });

const port = parentPort;
if (!port) {
	throw new Error('JSON diff formatter requires a worker thread');
}

port.on('message', ({ id, before, after }: JsonDiffRequest) => {
	let result: JsonDiffResult;
	try {
		result = { id, diff: diffString(before, after, { color: false }) };
	} catch (error) {
		result = { id, error: AnyToString(error) };
	}
	port.postMessage(result);
});

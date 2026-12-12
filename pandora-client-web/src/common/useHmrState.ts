/// <reference types="webpack/module" />

import { useLayoutEffect, useState, type Dispatch, type SetStateAction } from 'react';

/** Retains committed state through replacement of the caller's Webpack module. Use a unique key within that module. */
export function useHmrState<T>(
	hot: webpack.Hot | undefined,
	key: string,
	initialize: () => T,
): [T, Dispatch<SetStateAction<T>>] {
	const [state, setState] = useState(() => {
		const previous = (hot?.data as { reactState?: Record<string, T>; } | undefined)?.reactState;
		return previous != null && Object.hasOwn(previous, key) ? previous[key] : initialize();
	});

	useLayoutEffect(() => {
		if (hot == null)
			return;

		const save = (data: { reactState?: Record<string, T>; }) => {
			data.reactState ??= {};
			data.reactState[key] = state;
		};
		hot.dispose(save);
		return () => hot.removeDisposeHandler(save);
	}, [hot, key, state]);

	return [state, setState];
}

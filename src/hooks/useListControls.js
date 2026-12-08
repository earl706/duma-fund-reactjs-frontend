import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

export const LIST_PAGE_SIZE = 10;

function readStoredControls(key) {
	if (!key) return null;
	try {
		const raw = window.localStorage.getItem(key);
		if (!raw) return null;
		const parsed = JSON.parse(raw);
		return parsed && typeof parsed === 'object' ? parsed : null;
	} catch {
		return null;
	}
}

function writeStoredControls(key, value) {
	if (!key) return;
	try {
		window.localStorage.setItem(key, JSON.stringify(value));
	} catch {
		/* ignore quota / private mode */
	}
}

function storedFilters(stored, defaults) {
	if (!stored) return defaults;
	return stored.filters && typeof stored.filters === 'object' ? stored.filters : {};
}

/**
 * Page / search / ordering / filters for list pages.
 * Pass `persistKey` to remember search + filters in localStorage
 * (e.g. per profile), rehydrating when the key changes.
 */
export function useListControls({
	defaultOrdering = '',
	defaultFilters = {},
	persistKey = null
} = {}) {
	const [initialStored] = useState(() => readStoredControls(persistKey));
	const [page, setPage] = useState(1);
	const [search, setSearch] = useState(initialStored?.search ?? '');
	const [debouncedSearch, setDebouncedSearch] = useState('');
	const [ordering, setOrdering] = useState(defaultOrdering);
	const [filters, setFilters] = useState(() => storedFilters(initialStored, defaultFilters));

	// Snapshot of what was hydrated for the current key, so a key switch never
	// writes the previous profile's controls into the new key.
	const hydrated = useRef({ key: persistKey, search, filters });

	useEffect(() => {
		if (!persistKey) return;
		if (hydrated.current.key !== persistKey) {
			const stored = readStoredControls(persistKey);
			const nextSearch = typeof stored?.search === 'string' ? stored.search : '';
			const nextFilters = storedFilters(stored, defaultFilters);
			hydrated.current = { key: persistKey, search: nextSearch, filters: nextFilters };
			setSearch(nextSearch);
			setFilters(nextFilters);
			return;
		}
		writeStoredControls(persistKey, { search, filters });
	}, [persistKey, search, filters, defaultFilters]);

	useEffect(() => {
		const id = window.setTimeout(() => setDebouncedSearch(search.trim()), 300);
		return () => window.clearTimeout(id);
	}, [search]);

	useEffect(() => {
		setPage(1);
	}, [debouncedSearch, ordering, filters]);

	const setFilter = useCallback((key, value) => {
		setFilters((current) => {
			const next = { ...current };
			if (value === '' || value == null) delete next[key];
			else next[key] = value;
			return next;
		});
	}, []);

	const queryParams = useMemo(
		() => ({
			page,
			page_size: LIST_PAGE_SIZE,
			...(debouncedSearch ? { search: debouncedSearch } : {}),
			...(ordering ? { ordering } : {}),
			...filters
		}),
		[page, debouncedSearch, ordering, filters]
	);

	return {
		page,
		setPage,
		search,
		setSearch,
		ordering,
		setOrdering,
		filters,
		setFilter,
		setFilters,
		queryParams,
		pageSize: LIST_PAGE_SIZE
	};
}

/** Client-side pagination for endpoints that return a full array. */
export function paginateClient(items, page, pageSize = LIST_PAGE_SIZE) {
	const count = items.length;
	const total_pages = Math.max(1, Math.ceil(count / pageSize));
	const safePage = Math.min(Math.max(1, page), total_pages);
	const start = (safePage - 1) * pageSize;
	return {
		results: items.slice(start, start + pageSize),
		count,
		total_pages,
		page: safePage,
		page_size: pageSize
	};
}

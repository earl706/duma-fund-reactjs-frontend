import { useQuery } from '@tanstack/react-query';

import { useActiveProfileId } from '../stores/profileStore';
import { get } from './api';
import { useDebouncedValue } from './purchases';

/**
 * Existing profile transaction titles/merchants matching a typed query.
 * Backend ranks exact > prefix > contains, then frequency and recency.
 */
export function fetchTransactionSuggestions(field, query, limit = 5) {
	return get('/finance/transactions/suggestions/', {
		params: { field, q: query, limit }
	});
}

export function useTransactionSuggestions(
	field,
	query,
	{ enabled = true, limit = 5, debounceMs = 180 } = {}
) {
	const trimmed = (query || '').trim();
	const debounced = useDebouncedValue(trimmed, debounceMs);
	const profileId = useActiveProfileId();
	return useQuery({
		queryKey: ['finance-transaction-suggestions', profileId, field, debounced, limit],
		queryFn: () => fetchTransactionSuggestions(field, debounced, limit),
		enabled: enabled && profileId != null && debounced.length >= 1,
		staleTime: 15_000
	});
}

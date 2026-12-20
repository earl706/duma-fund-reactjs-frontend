import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
	ArrowLeftRight,
	BookUser,
	FileDown,
	FileUp,
	Plus,
	Redo2,
	ScanLine,
	Undo2
} from 'lucide-react';

import { cashSourceId, resolveSourceId, sourceSelectOptions } from '../lib/balanceSources';
import { categoriesApi, sourcesApi, transactionsApi, useFinanceBalance } from '../lib/resources';
import { del, patch, post } from '../lib/api';
import { fetchAllPages } from '../lib/fetchAll';
import { useMobileLayout } from '../hooks/useMobileLayout';
import { downloadBlob } from '../lib/groceryReceipt';
import { firstCommittedTransactionId, mediaUrl } from '../lib/receiptScan';
import { STATUS_TONE } from '../lib/status';
import { formatDateLong, hasUpcomingBalance, parseDateShort } from '../lib/format';
import { CostAmount } from '../components/finance/CostAmount';
import {
	categoryPath,
	defaultCategoryId,
	mapLimit,
	parseTransactionsCsv,
	resolveCategories,
	serializeTransactionsCsv
} from '../lib/transactionCsv';
import {
	buildTransactionSnapshot,
	editBeforeFromRow,
	snapshotFromBody
} from '../lib/transactionHistory';
import { moveTransaction } from '../lib/transactionReorder';
import { toast } from '../stores/toastStore';
import { useAuthStore } from '../stores/authStore';
import { useLedgerHistoryStore } from '../stores/ledgerHistoryStore';
import { useActiveProfileId, useCanEditLedger, useProfileStore } from '../stores/profileStore';
import { useListControls } from '../hooks/useListControls';
import { AccountsInformationModal } from '../components/finance/AccountsInformationModal';
import { AuthorChip } from '../components/finance/AuthorChip';
import { ReceiptImportModal } from '../components/finance/ReceiptImportModal';
import { MobileTransactionsView } from '../components/finance/MobileTransactionsView';
import { MobileTransactionEditModal } from '../components/finance/MobileTransactionEditModal';
import { ConversationalTransactionModal } from '../components/finance/ConversationalTransactionModal';
import { MoveMoneyModal } from '../components/finance/MoveMoneyModal';
import {
	LedgerAmount,
	TxnCornerBadges,
	TypeGlyphCompact
} from '../components/finance/txnDisplay';
import { TransactionCalendarView } from '../components/finance/TransactionCalendarView';
import {
	parseAnchorDate,
	toISODate,
	visibleRange
} from '../components/finance/transactionCalendar';
import {
	CategoryGlyphs,
	expenseCategoryOptions,
	formatCategoryTags,
	MAX_EXPENSE_CATEGORIES
} from '../components/finance/CategoryMultiSelect';
import { PageHeader } from '../components/layout/PageHeader';
import { StickyPageChrome } from '../components/layout/StickyPageChrome';
import {
	Badge,
	Button,
	DataSheet,
	EmptyState,
	IconChoiceGroup,
	ListToolbar,
	LoadingSwap,
	Modal,
	RecordInfoModal
} from '../components/ui';

const VIEW_OPTIONS = [
	{ value: 'list', label: 'List', title: 'List view' },
	{ value: 'calendar', label: 'Calendar', title: 'Calendar view' }
];

const CAL_VALUES = new Set(['day', 'week', 'month', 'year']);

const TYPE_OPTIONS = [
	{ value: 'expense', label: 'Expense' },
	{ value: 'income', label: 'Income' },
	{ value: 'transfer_in', label: 'Transfer in' },
	{ value: 'transfer_out', label: 'Transfer out' }
];

const DEFAULT_ORDERING = '-date_effective,day_order,-created_at';

function SignedAmount({ amount, type, row, className }) {
	return <LedgerAmount amount={amount} type={type} row={row} className={className} bold />;
}

function isoDate(d) {
	const y = d.getFullYear();
	const m = String(d.getMonth() + 1).padStart(2, '0');
	const day = String(d.getDate()).padStart(2, '0');
	return `${y}-${m}-${day}`;
}

function todayISO() {
	return isoDate(new Date());
}

function tomorrowISO() {
	const d = new Date();
	d.setDate(d.getDate() + 1);
	return isoDate(d);
}

const LAST_SOURCE_KEY_PREFIX = 'dumafund.transactions.lastSource.';

function readLastSourceId(profileId) {
	if (profileId == null) return null;
	try {
		const raw = window.localStorage.getItem(`${LAST_SOURCE_KEY_PREFIX}${profileId}`);
		if (raw == null || raw === '') return null;
		const n = Number(raw);
		return Number.isFinite(n) ? n : null;
	} catch {
		return null;
	}
}

function writeLastSourceId(profileId, sourceId) {
	if (profileId == null || sourceId == null) return;
	try {
		window.localStorage.setItem(`${LAST_SOURCE_KEY_PREFIX}${profileId}`, String(sourceId));
	} catch {
		// Ignore storage failures (private mode / quota).
	}
}

function categoryLabel(cat) {
	if (!cat) return '—';
	return cat.parent_name ? `${cat.parent_name} › ${cat.name}` : cat.name;
}

function resolvePreferredView(user) {
	return user?.default_transactions_view === 'calendar' ? 'calendar' : 'list';
}

function applyViewParam(params, nextView, preferred) {
	if (nextView === preferred) params.delete('view');
	else params.set('view', nextView);
}

function isEditableHotkeyTarget(target) {
	if (!target || !(target instanceof Element)) return false;
	const tag = target.tagName;
	if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
	if (target.isContentEditable) return true;
	return Boolean(target.closest('[contenteditable="true"]'));
}

export default function TransactionsPage() {
	const [searchParams, setSearchParams] = useSearchParams();
	const queryClient = useQueryClient();
	const mobile = useMobileLayout();
	const { data: balance } = useFinanceBalance();
	const walletBalanceChips = useMemo(() => {
		const list = balance?.sources || [];
		return list.filter((s) => s.status === 'active' && Number(s.balance) !== 0);
	}, [balance?.sources]);
	const canEdit = useCanEditLedger();
	const profileId = useActiveProfileId();
	const user = useAuthStore((s) => s.user);
	const updateUser = useAuthStore((s) => s.updateUser);
	const preferredView = resolvePreferredView(user);
	const showAuthors = useProfileStore((s) => {
		const active = s.profiles.find((p) => p.id === s.activeProfileId);
		return (active?.member_count ?? 0) > 1;
	});
	const { data: categoriesData } = categoriesApi.useList({ page_size: 100, kind: 'expense' });
	const { data: incomeCats } = categoriesApi.useList({ page_size: 100, kind: 'income' });
	const { data: sourcesData } = sourcesApi.useList({ page_size: 100 });

	const urlView = searchParams.get('view');
	const view = urlView === 'calendar' || urlView === 'list' ? urlView : preferredView;
	const calGrain = CAL_VALUES.has(searchParams.get('cal')) ? searchParams.get('cal') : 'month';
	const dateParam = searchParams.get('date');
	const calAnchor = useMemo(() => parseAnchorDate(dateParam), [dateParam]);

	const patchSearchParams = useCallback(
		(mutate) => {
			setSearchParams(
				(prev) => {
					const next = new URLSearchParams(prev);
					mutate(next);
					return next;
				},
				{ replace: true }
			);
		},
		[setSearchParams]
	);

	const setView = (nextView) => {
		patchSearchParams((next) => {
			applyViewParam(next, nextView, preferredView);
		});
	};

	const setCalGrain = (grain) => {
		patchSearchParams((next) => {
			applyViewParam(next, 'calendar', preferredView);
			if (grain === 'month') next.delete('cal');
			else next.set('cal', grain);
		});
	};

	const setCalAnchor = (date) => {
		patchSearchParams((next) => {
			applyViewParam(next, 'calendar', preferredView);
			const iso = toISODate(date instanceof Date ? date : parseAnchorDate(date));
			const today = toISODate(new Date());
			if (iso === today) next.delete('date');
			else next.set('date', iso);
		});
	};

	const saveDefaultView = useMutation({
		mutationFn: (nextView) => patch('/auth/me/', { default_transactions_view: nextView }),
		onSuccess: (data) => {
			updateUser(data);
			const nextPreferred = resolvePreferredView(data);
			patchSearchParams((next) => applyViewParam(next, view, nextPreferred));
			toast.success('Default transactions view updated.');
		},
		onError: () => toast.error('Could not update default view.')
	});

	const calRange = useMemo(() => visibleRange(calAnchor, calGrain), [calAnchor, calGrain]);

	const expenseCategories = useMemo(() => categoriesData?.results || [], [categoriesData?.results]);
	const incomeCategories = useMemo(() => incomeCats?.results || [], [incomeCats?.results]);
	const allCategories = useMemo(() => {
		const map = new Map();
		[...expenseCategories, ...incomeCategories].forEach((c) => map.set(c.id, c));
		return map;
	}, [expenseCategories, incomeCategories]);

	const defaultExpenseCategoryId =
		expenseCategories.find((c) => c.name === 'Other' && !c.parent)?.id || expenseCategories[0]?.id;
	const defaultIncomeCategoryId =
		incomeCategories.find((c) => c.name === 'Other' && !c.parent)?.id || incomeCategories[0]?.id;

	const expenseSelectOptions = useMemo(
		() => expenseCategoryOptions(expenseCategories),
		[expenseCategories]
	);
	const incomeSelectOptions = useMemo(
		() => incomeCategories.map((c) => ({ value: String(c.id), label: c.name })),
		[incomeCategories]
	);

	const sources = useMemo(() => sourcesData?.results || [], [sourcesData?.results]);
	const sourcesById = useMemo(() => {
		const map = new Map();
		sources.forEach((s) => map.set(s.id, s));
		return map;
	}, [sources]);
	const sourceSelectOpts = useMemo(
		() =>
			sourceSelectOptions(sources).map((s) => ({
				value: String(s.id),
				label: s.name
			})),
		[sources]
	);

	const defaultListFilters = useMemo(
		() => (mobile ? { status: 'active', horizon: 'current' } : { horizon: 'current' }),
		[mobile]
	);
	const listControlsKey =
		profileId != null
			? `dumafund.transactions.controls.${profileId}.${mobile ? 'mobile' : 'desktop'}`
			: null;

	const { search, setSearch, ordering, setOrdering, filters, setFilter, queryParams } =
		useListControls({
			defaultOrdering: DEFAULT_ORDERING,
			defaultFilters: defaultListFilters,
			persistKey: listControlsKey
		});

	/** Creates (add / duplicate / CSV / receipt) reset sort; edits/deletes keep it. */
	const resetDefaultOrdering = useCallback(() => {
		setOrdering(DEFAULT_ORDERING);
	}, [setOrdering]);

	const listParams = useMemo(() => {
		const rest = { ...queryParams };
		delete rest.page;
		delete rest.page_size;
		if (rest.horizon === 'upcoming') {
			rest.date_effective__gt = todayISO();
		} else if (rest.horizon === 'current') {
			rest.date_effective__lte = todayISO();
		}
		delete rest.horizon;
		return rest;
	}, [queryParams]);

	const calParams = useMemo(() => {
		const today = todayISO();
		let start = toISODate(calRange.start);
		let end = toISODate(calRange.end);
		if (filters.horizon === 'current' && end > today) end = today;
		if (filters.horizon === 'upcoming') {
			const tomorrow = tomorrowISO();
			if (start < tomorrow) start = tomorrow;
		}
		return {
			status: 'active',
			date_effective__gte: start,
			date_effective__lte: end,
			...(queryParams.search ? { search: queryParams.search } : {}),
			ordering: '-date_effective,day_order,-created_at'
		};
	}, [calRange, filters.horizon, queryParams.search]);

	const {
		data: rows = [],
		isLoading,
		isError
	} = useQuery({
		queryKey: ['finance-transactions', 'all', profileId, listParams],
		queryFn: () => fetchAllPages('/finance/transactions/', listParams),
		enabled: profileId != null && view === 'list'
	});

	const {
		data: calendarRows = [],
		isLoading: calendarLoading,
		isError: calendarError
	} = useQuery({
		queryKey: ['finance-transactions', 'calendar', profileId, calParams],
		queryFn: () => fetchAllPages('/finance/transactions/', calParams),
		enabled: profileId != null && view === 'calendar'
	});

	const viewToggle = (
		<div className="flex flex-wrap items-center gap-2">
			{view !== preferredView ? (
				<Button
					type="button"
					variant="secondary"
					className="h-9"
					loading={saveDefaultView.isPending}
					onClick={() => saveDefaultView.mutate(view)}
				>
					Set as default
				</Button>
			) : null}
			<IconChoiceGroup
				groupKey="view"
				options={VIEW_OPTIONS}
				value={view}
				onChange={setView}
				ariaLabel="Transactions view"
			/>
		</div>
	);

	const [deleteTarget, setDeleteTarget] = useState(null);
	const [editTarget, setEditTarget] = useState(null);
	const [bulkDeleteIds, setBulkDeleteIds] = useState(null);
	const [infoTarget, setInfoTarget] = useState(null);
	const [autoEdit, setAutoEdit] = useState(null);
	const [pendingFocusId, setPendingFocusId] = useState(null);
	const [bulkDeleting, setBulkDeleting] = useState(false);
	const [duplicating, setDuplicating] = useState(false);
	const [composer, setComposer] = useState(null);
	const composerNonceRef = useRef(0);
	const [scanOpen, setScanOpen] = useState(false);
	const [accountsOpen, setAccountsOpen] = useState(false);
	const [moveOpen, setMoveOpen] = useState(false);
	const [selectedIds, setSelectedIds] = useState([]);
	const [selectionBarSlot, setSelectionBarSlot] = useState(null);
	const [importDraft, setImportDraft] = useState(null);
	const [csvBusy, setCsvBusy] = useState(false);
	const [csvProgress, setCsvProgress] = useState('');
	const [deletePreparing, setDeletePreparing] = useState(false);
	const [reorderingId, setReorderingId] = useState(null);
	/** Row id → column keys waiting on PATCH (optimistic UI + spinner). */
	const [pendingCells, setPendingCells] = useState({});
	const fileInputRef = useRef(null);
	const txnListKey = useMemo(
		() => ['finance-transactions', 'all', profileId, listParams],
		[profileId, listParams]
	);
	const onSelectionChange = useCallback((ids) => setSelectedIds(ids), []);
	const profileName = useProfileStore(
		(s) => s.profiles.find((p) => p.id === s.activeProfileId)?.name
	);

	const pushHistory = useLedgerHistoryStore((s) => s.push);
	const bindHistoryProfile = useLedgerHistoryStore((s) => s.bindProfile);
	const undoHistory = useLedgerHistoryStore((s) => s.undo);
	const redoHistory = useLedgerHistoryStore((s) => s.redo);
	const historyBusy = useLedgerHistoryStore((s) => s.busy);
	const canUndoHistory = useLedgerHistoryStore((s) => s.past.length > 0);
	const canRedoHistory = useLedgerHistoryStore((s) => s.future.length > 0);

	useEffect(() => {
		bindHistoryProfile(profileId);
	}, [profileId, bindHistoryProfile]);

	useEffect(() => {
		if (pendingFocusId == null) return;
		if (!rows.some((r) => r.id === pendingFocusId)) return;
		setAutoEdit({
			id: pendingFocusId,
			field: 'title',
			key: `${pendingFocusId}-${Date.now()}`
		});
		setPendingFocusId(null);
	}, [rows, pendingFocusId]);

	const refreshAfterHistory = useCallback(async () => {
		await queryClient.invalidateQueries({ queryKey: ['finance-transactions'] });
		queryClient.invalidateQueries({ queryKey: ['finance-transaction-suggestions'] });
		queryClient.invalidateQueries({ queryKey: ['finance-balance'] });
		queryClient.invalidateQueries({ queryKey: ['finance-analytics'] });
	}, [queryClient]);

	const runUndo = useCallback(async () => {
		if (!canEdit || historyBusy) return;
		const ok = await undoHistory();
		if (ok) await refreshAfterHistory();
	}, [canEdit, historyBusy, undoHistory, refreshAfterHistory]);

	const runRedo = useCallback(async () => {
		if (!canEdit || historyBusy) return;
		const ok = await redoHistory();
		if (ok) await refreshAfterHistory();
	}, [canEdit, historyBusy, redoHistory, refreshAfterHistory]);

	useEffect(() => {
		if (!canEdit) return undefined;
		const onKey = (e) => {
			if (!(e.metaKey || e.ctrlKey)) return;
			if (isEditableHotkeyTarget(e.target)) return;
			const key = e.key.toLowerCase();
			if (key === 'z' && !e.shiftKey) {
				e.preventDefault();
				runUndo();
				return;
			}
			if ((key === 'z' && e.shiftKey) || key === 'y') {
				e.preventDefault();
				runRedo();
			}
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	}, [canEdit, runUndo, runRedo]);

	const historyButtons = canEdit ? (
		<div className="flex items-center gap-1">
			<Button
				type="button"
				variant="secondary"
				size="icon"
				aria-label="Undo"
				title="Undo"
				disabled={!canUndoHistory || historyBusy}
				onClick={runUndo}
			>
				<Undo2 size={16} />
			</Button>
			<Button
				type="button"
				variant="secondary"
				size="icon"
				aria-label="Redo"
				title="Redo"
				disabled={!canRedoHistory || historyBusy}
				onClick={runRedo}
			>
				<Redo2 size={16} />
			</Button>
		</div>
	) : null;

	const updateTxn = transactionsApi.useUpdate({
		onSuccess: () => {
			queryClient.invalidateQueries({ queryKey: ['finance-balance'] });
			queryClient.invalidateQueries({ queryKey: ['finance-transaction-suggestions'] });
		}
	});
	const removeTxn = transactionsApi.useRemove({
		onSuccess: () => {
			toast.success('Transaction deleted.');
			setDeleteTarget(null);
			queryClient.invalidateQueries({ queryKey: ['finance-balance'] });
			queryClient.invalidateQueries({ queryKey: ['finance-transaction-suggestions'] });
		}
	});

	const resolveDefaultSourceId = useCallback(() => {
		const active = sourceSelectOptions(sources);
		const activeIds = new Set(active.map((s) => String(s.id)));
		const remembered = readLastSourceId(profileId);
		if (remembered != null && activeIds.has(String(remembered))) return String(remembered);
		const cash = cashSourceId(sources);
		if (cash != null && activeIds.has(String(cash))) return String(cash);
		return active[0] ? String(active[0].id) : '';
	}, [sources, profileId]);

	const openNewTxn = useCallback(() => {
		if (!defaultExpenseCategoryId) {
			toast.error('Create an expense category first.');
			return;
		}
		composerNonceRef.current += 1;
		setComposer({
			nonce: composerNonceRef.current,
			mode: 'create',
			initial: null,
			items: [],
			defaultSourceId: resolveDefaultSourceId()
		});
	}, [defaultExpenseCategoryId, resolveDefaultSourceId]);

	const duplicateTxn = async (row) => {
		if (duplicating || !row?.id) return;
		setDuplicating(true);
		try {
			const snapshot = await buildTransactionSnapshot(row, { dates: 'today' });
			const { items = [], ...initial } = snapshot;
			composerNonceRef.current += 1;
			setComposer({
				nonce: composerNonceRef.current,
				mode: 'duplicate',
				initial,
				items,
				defaultSourceId: resolveDefaultSourceId()
			});
		} catch {
			toast.error('Could not duplicate transaction.');
		} finally {
			setDuplicating(false);
		}
	};

	const handleComposerSubmit = async ({ body, items }) => {
		const created = await post('/finance/transactions/', body);
		let itemsFailed = false;
		if (body.type === 'expense' && items?.length && created?.id != null) {
			try {
				await mapLimit(items, 4, (item) =>
					post(`/finance/transactions/${created.id}/items/`, {
						title: item.title,
						cost: item.cost,
						quantity: item.quantity,
						unit: item.unit,
						status: item.status
					})
				);
			} catch {
				itemsFailed = true;
			}
		}
		if (created?.id != null) {
			pushHistory({
				type: 'create',
				id: created.id,
				snapshot: snapshotFromBody(body, items || [])
			});
		}
		writeLastSourceId(profileId, body.source);
		resetDefaultOrdering();
		await refreshLedger();
		if (itemsFailed) {
			toast.error('Transaction created, but line items could not be copied.');
		} else {
			toast.success(
				composer?.mode === 'duplicate' ? 'Transaction duplicated.' : 'Transaction created.'
			);
		}
	};

	const confirmSingleDelete = async () => {
		if (!deleteTarget?.id || removeTxn.isPending || deletePreparing) return;
		setDeletePreparing(true);
		try {
			const snapshot = await buildTransactionSnapshot(deleteTarget, { dates: 'preserve' });
			const deletedId = deleteTarget.id;
			await removeTxn.mutateAsync(deletedId);
			pushHistory({ type: 'delete', id: deletedId, snapshot });
		} catch {
			toast.error('Could not delete transaction.');
		} finally {
			setDeletePreparing(false);
		}
	};

	const exportRows = useMemo(() => {
		if (selectedIds.length) {
			const picked = new Set(selectedIds);
			return rows.filter((r) => picked.has(r.id));
		}
		return rows;
	}, [rows, selectedIds]);

	const refreshLedger = async () => {
		await queryClient.invalidateQueries({ queryKey: ['finance-transactions'] });
		queryClient.invalidateQueries({ queryKey: ['finance-transaction-suggestions'] });
		queryClient.invalidateQueries({ queryKey: ['finance-balance'] });
		queryClient.invalidateQueries({ queryKey: ['finance-analytics'] });
	};

	const exportCsv = async () => {
		if (csvBusy) return;
		if (!exportRows.length) {
			toast.error(
				selectedIds.length ? 'No selected transactions to export.' : 'Nothing to export.'
			);
			return;
		}
		setCsvBusy(true);
		setCsvProgress('Preparing export…');
		try {
			const [expenseCats, incomeCats, sourceRows] = await Promise.all([
				fetchAllPages('/finance/categories/', { kind: 'expense' }),
				fetchAllPages('/finance/categories/', { kind: 'income' }),
				fetchAllPages('/finance/sources/')
			]);
			const byId = new Map();
			[...expenseCats, ...incomeCats].forEach((c) => byId.set(c.id, c));
			const sourceNames = new Map(sourceRows.map((s) => [s.id, s.name]));
			const records = await mapLimit(exportRows, 6, async (row) => {
				const names =
					row.type === 'transfer_in' || row.type === 'transfer_out'
						? []
						: row.type === 'expense'
							? (row.categories?.length ? row.categories : row.category ? [row.category] : [])
									.map((id) => categoryPath(byId.get(id), byId))
									.filter(Boolean)
							: row.category != null
								? [categoryPath(byId.get(row.category), byId)].filter(Boolean)
								: [];
				let items = [];
				if (row.type === 'expense' && Number(row.item_count) > 0) {
					items = await fetchAllPages(`/finance/transactions/${row.id}/items/`);
				}
				return {
					type: row.type,
					title: row.title || '',
					merchant: row.merchant || '',
					amount: row.amount ?? '0.00',
					note: row.note || '',
					sourceName: sourceNames.get(row.source) || '',
					categoryNames: names,
					status: row.status || 'active',
					date_created: row.date_created || '',
					date_effective: row.date_effective || '',
					items
				};
			});
			const csv = serializeTransactionsCsv(records);
			const slug = String(profileName || 'ledger')
				.replace(/[^\w-]+/g, '-')
				.replace(/-+/g, '-')
				.replace(/^-|-$/g, '')
				.slice(0, 40);
			downloadBlob(
				new Blob([csv], { type: 'text/csv;charset=utf-8' }),
				`transactions-${slug || 'ledger'}-${todayISO()}.csv`
			);
			const n = records.length;
			const itemCount = records.reduce((sum, rec) => sum + (rec.items?.length || 0), 0);
			toast.success(
				selectedIds.length
					? `Exported ${n} selected transaction${n === 1 ? '' : 's'}${itemCount ? ` · ${itemCount} items` : ''}.`
					: `Exported ${n} transaction${n === 1 ? '' : 's'}${itemCount ? ` · ${itemCount} items` : ''}.`
			);
		} catch {
			toast.error('Could not export transactions.');
		} finally {
			setCsvBusy(false);
			setCsvProgress('');
		}
	};

	const onPickCsv = async (event) => {
		const file = event.target.files?.[0];
		event.target.value = '';
		if (!file || csvBusy) return;
		try {
			const text = await file.text();
			const { transactions, warnings } = parseTransactionsCsv(text);
			if (!transactions.length) {
				toast.error(warnings[0] || 'No transactions found in that file.');
				return;
			}
			setImportDraft({ transactions, warnings, fileName: file.name });
		} catch {
			toast.error('Could not read that CSV file.');
		}
	};

	const createImportedTransaction = async (draft, categoryLists) => {
		const isTransfer = draft.type === 'transfer_in' || draft.type === 'transfer_out';
		const kind = draft.type === 'income' ? 'income' : 'expense';
		const fallbackId = defaultCategoryId(categoryLists, kind);
		const resolved = isTransfer
			? { category: null, categories: [] }
			: resolveCategories(
					draft.categoryNames,
					kind,
					categoryLists,
					fallbackId,
					draft.type === 'expense' ? MAX_EXPENSE_CATEGORIES : 1
				);
		const body = {
			type: draft.type,
			title: draft.title || '',
			merchant: draft.merchant || '',
			amount: draft.amount ?? '0.00',
			note: draft.note || '',
			source: draft.source ?? undefined,
			category: isTransfer ? null : resolved.category,
			categories: draft.type === 'expense' ? resolved.categories : [],
			status: draft.status || 'active',
			date_created: draft.date_created || todayISO(),
			date_effective: draft.date_effective || todayISO()
		};
		if (!isTransfer && body.category == null) {
			throw new Error(
				draft.type === 'income'
					? 'Create an income category first.'
					: 'Create an expense category first.'
			);
		}
		const created = await post('/finance/transactions/', body);
		if (draft.type === 'expense' && draft.items?.length && created?.id != null) {
			await mapLimit(draft.items, 4, (item) =>
				post(`/finance/transactions/${created.id}/items/`, {
					title: item.title,
					cost: item.cost,
					quantity: item.quantity,
					unit: item.unit,
					status: item.status
				})
			);
		}
		return created;
	};

	const commitImport = async (mode) => {
		if (!importDraft?.transactions?.length || csvBusy) return;
		setCsvBusy(true);
		const drafts = importDraft.transactions;
		try {
			setCsvProgress('Loading categories…');
			const [expenseCats, incomeCats, sourceRows] = await Promise.all([
				fetchAllPages('/finance/categories/', { kind: 'expense' }),
				fetchAllPages('/finance/categories/', { kind: 'income' }),
				fetchAllPages('/finance/sources/')
			]);
			const categoryLists = [...expenseCats, ...incomeCats];
			const cashId = cashSourceId(sourceRows);

			let existingIds = [];
			if (mode === 'replace') {
				setCsvProgress('Reading current ledger…');
				const existing = await fetchAllPages('/finance/transactions/');
				existingIds = existing.map((row) => row.id);
			}

			let created = 0;
			const failures = [];
			for (let i = 0; i < drafts.length; i += 1) {
				setCsvProgress(`Importing ${i + 1} of ${drafts.length}…`);
				try {
					const draft = drafts[i];
					const sourceId = resolveSourceId(draft.sourceName, sourceRows, cashId);
					if (
						draft.sourceName &&
						sourceId === cashId &&
						draft.sourceName.trim().toLowerCase() !== 'cash'
					) {
						toast.error(`Unknown source "${draft.sourceName}"; using Cash.`);
					}
					await createImportedTransaction({ ...draft, source: sourceId }, categoryLists);
					created += 1;
				} catch (err) {
					failures.push(drafts[i].title || `Row ${i + 1}`);
					if (err?.message?.includes('category first')) {
						toast.error(err.message);
						break;
					}
				}
			}

			if (mode === 'replace' && created === drafts.length && existingIds.length) {
				setCsvProgress('Removing previous transactions…');
				await mapLimit(existingIds, 6, (id) => del(`/finance/transactions/${id}/`));
			}

			if (created > 0) resetDefaultOrdering();
			await refreshLedger();
			setImportDraft(null);

			if (created === drafts.length) {
				const extra =
					mode === 'replace' && existingIds.length
						? ` Replaced ${existingIds.length} existing.`
						: '';
				toast.success(`Imported ${created} transaction${created === 1 ? '' : 's'}.${extra}`);
			} else if (created) {
				const kept =
					mode === 'replace' ? ' Existing transactions were kept because some rows failed.' : '';
				toast.error(`Imported ${created} of ${drafts.length}. ${failures.length} failed.${kept}`);
			} else {
				toast.error('Could not import transactions.');
			}
		} catch {
			toast.error('Could not import transactions.');
		} finally {
			setCsvBusy(false);
			setCsvProgress('');
		}
	};

	const markPendingCells = (rowId, keys) => {
		if (!keys.length) return;
		setPendingCells((prev) => ({
			...prev,
			[rowId]: [...new Set([...(prev[rowId] || []), ...keys])]
		}));
	};

	const clearPendingCells = (rowId, keys) => {
		setPendingCells((prev) => {
			const current = prev[rowId];
			if (!current?.length) return prev;
			const drop = new Set(keys);
			const nextFields = current.filter((k) => !drop.has(k));
			const next = { ...prev };
			if (nextFields.length) next[rowId] = nextFields;
			else delete next[rowId];
			return next;
		});
	};

	const reorderTxn = useCallback(
		async (row, visualDirection) => {
			if (!canEdit || !row?.id || reorderingId != null) return;
			setReorderingId(row.id);
			markPendingCells(row.id, ['day_order']);
			try {
				const { moved, patches } = await moveTransaction(row.id, visualDirection, {
					ordering
				});
				if (!moved) {
					toast.info('Nothing to move in that direction.');
					return;
				}
				pushHistory({ type: 'reorder', id: row.id, patches });
				await queryClient.invalidateQueries({ queryKey: ['finance-transactions'] });
				queryClient.invalidateQueries({ queryKey: ['finance-balance'] });
			} catch {
				toast.error('Could not reorder transaction.');
			} finally {
				clearPendingCells(row.id, ['day_order']);
				setReorderingId(null);
			}
		},
		[canEdit, reorderingId, ordering, pushHistory, queryClient]
	);

	const commitCell = ({ id, field, value, patch }) => {
		const body = patch ? { id, ...patch } : { id, [field]: value };

		if (Object.prototype.hasOwnProperty.call(body, 'date_effective')) {
			const iso = parseDateShort(body.date_effective);
			if (!iso) {
				toast.error('Pick a valid date.');
				return;
			}
			body.date_effective = iso;
		}

		if (Object.prototype.hasOwnProperty.call(body, 'amount')) {
			const n = Number(body.amount);
			if (!Number.isFinite(n) || n < 0) {
				toast.error('Enter a valid amount.');
				return;
			}
			body.amount = n.toFixed(2);
		}

		if (Array.isArray(body.categories)) {
			body.categories = body.categories.map(Number);
			if (body.category != null) body.category = Number(body.category);
		} else if (body.category === '' || body.category === undefined) {
			if (field === 'category' || field === 'categories') body.category = null;
			else delete body.category;
		} else if (body.category != null) {
			body.category = Number(body.category);
		}

		if (body.source != null && body.source !== '') {
			body.source = Number(body.source);
		}

		const currentRow = rows.find((r) => r.id === id);
		const nextType = body.type ?? currentRow?.type;

		// Type changes must carry a compatible category (or none for transfers).
		if (body.type === 'transfer_in' || body.type === 'transfer_out') {
			body.category = null;
			body.categories = [];
			body.is_partial = false;
		} else if (body.type === 'income') {
			const current = allCategories.get(body.category) || allCategories.get(currentRow?.category);
			if (!current || current.kind !== 'income') {
				if (!defaultIncomeCategoryId) {
					toast.error('Create an income category first.');
					return;
				}
				body.category = defaultIncomeCategoryId;
			}
			body.categories = [];
			body.is_partial = false;
		} else if (body.type === 'expense') {
			const current = allCategories.get(body.category) || allCategories.get(currentRow?.category);
			if (!current || current.kind !== 'expense') {
				if (!defaultExpenseCategoryId) {
					toast.error('Create an expense category first.');
					return;
				}
				body.category = defaultExpenseCategoryId;
				body.categories = [defaultExpenseCategoryId];
			} else if (!body.categories?.length) {
				body.categories = currentRow?.categories?.length ? currentRow.categories : [body.category];
			}
		}

		// Moves only: clear stale to_source/fee when type is not transfer_out.
		if (nextType !== 'transfer_out' && (currentRow?.to_source != null || body.type)) {
			body.to_source = null;
			body.fee = '0.00';
		}

		const { id: rowId, ...optimistic } = body;
		const before = editBeforeFromRow(currentRow, optimistic);
		const pendingKeys = new Set(Object.keys(optimistic));
		if (pendingKeys.has('category') || pendingKeys.has('categories')) {
			pendingKeys.add('categories');
		}
		const uiKeys = [...pendingKeys];

		markPendingCells(rowId, uiKeys);
		queryClient.setQueryData(txnListKey, (old) => {
			if (!Array.isArray(old)) return old;
			return old.map((row) => (row.id === rowId ? { ...row, ...optimistic } : row));
		});

		updateTxn.mutate(body, {
			onSuccess: () => {
				pushHistory({ type: 'edit', id: rowId, before, after: optimistic });
			},
			onError: () => {
				clearPendingCells(rowId, uiKeys);
				queryClient.invalidateQueries({ queryKey: ['finance-transactions'] });
			},
			onSettled: () => clearPendingCells(rowId, uiKeys)
		});
	};

	const columns = useMemo(
		() => [
			{
				key: 'open',
				label: '',
				type: 'action-link',
				className: 'w-8',
				linkTo: (row) => `/transactions/${row.id}`,
				linkAriaLabel: (row) => `Open ${row.title || 'transaction'}`
			},
			{
key: 'type',
			label: 'Type',
			editable: true,
			type: 'select',
			options: TYPE_OPTIONS,
			className: 'w-[6%]',
				render: (row) => {
					if (!row.type) return <span className="text-muted/50">—</span>;
					const label =
						TYPE_OPTIONS.find((o) => o.value === row.type)?.label || row.type;
					return <TypeGlyphCompact type={row.type} label={label} />;
				},
				cornerBadge: (row) => <TxnCornerBadges row={row} />
			},
			{
				key: 'source',
				label: 'Source',
				editable: true,
				type: 'select',
				options: sourceSelectOpts,
				className: 'w-[11%]',
				getDisplay: (row) => sourcesById.get(row.source)?.name || '—'
			},
			{
				key: 'title',
				label: 'Title',
				editable: true,
				className: 'w-[22%]',
				purchaseHint: (row) => row.type === 'expense',
				getDisplay: (row) => {
					if (row.type === 'transfer_out' && row.to_source != null) {
						return (
							row.title ||
							`${sourcesById.get(row.source)?.name || '?'} → ${sourcesById.get(row.to_source)?.name || '?'}`
						);
					}
					return row.title || '';
				}
			},
			{
			key: 'merchant',
			label: 'Store',
			editable: true,
			className: 'w-[21%]',
				getDisplay: (row) => row.merchant || 'Unknown'
			},
			{
				key: 'amount',
				label: 'Amount',
				editable: true,
				align: 'right',
				inputType: 'number',
				truncate: false,
				className: 'w-[9%]',
				getDraft: (row) => String(row.amount ?? ''),
				render: (row) => <SignedAmount amount={row.amount} type={row.type} row={row} />
			},
			{
				key: 'categories',
				label: 'Category',
				editable: true,
				type: 'txn-category',
				required: true,
				maxSelections: MAX_EXPENSE_CATEGORIES,
				expenseOptions: expenseSelectOptions,
				incomeOptions: incomeSelectOptions,
				className: 'w-[11%]',
				sortKey: 'category__name',
				render: (row) => {
					if (row.type === 'transfer_in' || row.type === 'transfer_out') {
						return <span className="text-muted/50">—</span>;
					}
					const ids =
						row.type === 'expense'
							? row.categories?.length
								? row.categories
								: row.category
									? [row.category]
									: []
							: row.category != null
								? [row.category]
								: [];
					return (
						<CategoryGlyphs
							ids={ids}
							categoryMap={allCategories}
							primaryId={row.category ?? ids[0] ?? null}
						/>
					);
				},
				getDraft: (row) => {
					if (row.type === 'expense') {
						const ids = row.categories?.length
							? row.categories
							: row.category
								? [row.category]
								: [];
						return JSON.stringify({ ids, primaryId: row.category ?? ids[0] ?? null });
					}
					return row.category != null ? String(row.category) : '';
				},
				buildPatch: (ids, primaryId) => ({
					category: primaryId,
					categories: ids
				})
			},
			{
				key: 'date_effective',
				label: 'Effective',
				editable: true,
				inputType: 'date',
				required: true,
				className: 'w-[10%]',
				getDisplay: (row) => (row.date_effective ? formatDateLong(row.date_effective) : '—'),
				getDraft: (row) => row.date_effective || ''
			},
			{
				key: 'actions',
				label: '',
				type: 'actions',
				actions: ['reorder', 'info', 'duplicate', 'delete'],
				className: showAuthors ? 'w-[16.5rem]' : 'w-[14.75rem]',
				leading: showAuthors
					? (row) => (
							<span className="mr-0.5 inline-flex items-center">
								<AuthorChip author={row.author} size={22} />
							</span>
						)
					: undefined
			}
		],
		[
			allCategories,
			expenseSelectOptions,
			incomeSelectOptions,
			showAuthors,
			sourceSelectOpts,
			sourcesById
		]
	);

	const infoFields = (txn) => {
		if (!txn) return [];
		const cat = txn.category != null ? allCategories.get(txn.category) : null;
		const expenseTags =
			txn.type === 'expense'
				? formatCategoryTags(
						txn.categories?.length ? txn.categories : txn.category ? [txn.category] : [],
						allCategories,
						txn.category
					)
				: categoryLabel(cat);
		return [
			{ label: 'Title', value: txn.title || '—' },
			{ label: 'Store', value: txn.merchant || 'Unknown' },
			{ label: 'Type', value: txn.type },
			{ label: 'Source', value: sourcesById.get(txn.source)?.name || '—' },
			{
				label: 'Amount',
				value: <SignedAmount amount={txn.amount} type={txn.type} row={txn} />
			},
			{ label: 'Category', value: expenseTags },
			{
				label: 'Partial',
				value:
					txn.type === 'expense' ? (
						canEdit ? (
							<label className="inline-flex cursor-pointer items-center gap-2">
								<input
									type="checkbox"
									className="border-line text-primary focus-visible:ring-primary/40 h-3.5 w-3.5 rounded-sm"
									checked={Boolean(txn.is_partial)}
									disabled={updateTxn.isPending}
									onChange={(e) => {
										const next = e.target.checked;
										setInfoTarget((prev) => (prev ? { ...prev, is_partial: next } : prev));
										updateTxn.mutate({ id: txn.id, is_partial: next });
									}}
								/>
								<span className="text-fg">Partial receipt</span>
							</label>
						) : txn.is_partial ? (
							<Badge tone="warning">Partial</Badge>
						) : (
							'—'
						)
					) : (
						'—'
					)
			},
			{
				label: 'Status',
				value: (
					<Badge tone={STATUS_TONE[txn.status] || 'neutral'} className="capitalize">
						{txn.status}
					</Badge>
				)
			},
			{ label: 'Note', value: txn.note || '—' },
			{
				label: 'Receipt',
				value: txn.receipt_image ? (
					<a
						href={mediaUrl(txn.receipt_image)}
						target="_blank"
						rel="noopener noreferrer"
						className="text-primary hover:underline"
					>
						View receipt
					</a>
				) : (
					'—'
				)
			},
			{ label: 'ID', value: txn.id },
			{ label: 'UUID', value: txn.uuid },
			...(showAuthors
				? [
						{
							label: 'Author',
							value: txn.author
								? (txn.author.full_name || '').trim() || txn.author.email || '—'
								: '—'
						}
					]
				: [])
		];
	};

	const deleteDialog = (
		<Modal
			open={Boolean(deleteTarget)}
			onClose={() => !removeTxn.isPending && !deletePreparing && setDeleteTarget(null)}
			title="Delete transaction"
			size="sm"
			footer={
				<>
					<Button
						variant="secondary"
						onClick={() => setDeleteTarget(null)}
						disabled={removeTxn.isPending || deletePreparing}
					>
						Cancel
					</Button>
					<Button
						variant="danger"
						loading={removeTxn.isPending || deletePreparing}
						onClick={confirmSingleDelete}
					>
						Delete
					</Button>
				</>
			}
		>
			<p className="text-muted text-sm">
				Delete{' '}
				<span className="text-fg font-medium">{deleteTarget?.title || 'this transaction'}</span>?
				Line items will be removed. You can undo from the toolbar.
			</p>
		</Modal>
	);

	const closeComposer = useCallback(() => {
		setComposer((prev) => (prev && !prev.closing ? { ...prev, closing: true } : prev));
	}, []);

	const composerModal = composer ? (
		<ConversationalTransactionModal
			key={composer.nonce}
			open={!composer.closing}
			mode={composer.mode || 'create'}
			initial={composer.initial ?? null}
			items={composer.items ?? []}
			sources={sources}
			expenseCategories={expenseCategories}
			incomeCategories={incomeCategories}
			defaultExpenseCategoryId={defaultExpenseCategoryId}
			defaultIncomeCategoryId={defaultIncomeCategoryId}
			defaultSourceId={composer.defaultSourceId ?? ''}
			onClose={closeComposer}
			onSubmit={handleComposerSubmit}
		/>
	) : null;

	if (mobile) {
		return (
			<>
				<MobileTransactionsView
					balance={balance}
					rows={rows}
					sourcesById={sourcesById}
					isLoading={isLoading}
					isError={isError}
					search={search}
					setSearch={setSearch}
					filters={filters}
					setFilter={setFilter}
					onAdd={canEdit ? openNewTxn : undefined}
					adding={false}
					onRequestDelete={canEdit ? setDeleteTarget : undefined}
					onRequestEdit={canEdit ? setEditTarget : undefined}
					onAccounts={() => setAccountsOpen(true)}
					onMove={canEdit ? () => setMoveOpen(true) : undefined}
					onUndo={canEdit ? runUndo : undefined}
					onRedo={canEdit ? runRedo : undefined}
					canUndo={canUndoHistory}
					canRedo={canRedoHistory}
					historyBusy={historyBusy}
					viewToggle={viewToggle}
					view={view}
					calendar={
						<TransactionCalendarView
							anchor={calAnchor}
							grain={calGrain}
							onAnchorChange={setCalAnchor}
							onGrainChange={setCalGrain}
							transactions={calendarRows}
							loading={calendarLoading}
							error={calendarError}
							aggregateOnly
							canEdit={canEdit}
							onReorder={canEdit ? reorderTxn : undefined}
							reorderingId={reorderingId}
						/>
					}
				/>
				<AccountsInformationModal open={accountsOpen} onClose={() => setAccountsOpen(false)} />
				<MoveMoneyModal
					open={moveOpen}
					onClose={() => setMoveOpen(false)}
					sources={balance?.sources || sources}
				/>
				<MobileTransactionEditModal
					open={Boolean(editTarget)}
					row={editTarget}
					sourceOptions={sourceSelectOpts}
					expenseOptions={expenseSelectOptions}
					incomeOptions={incomeSelectOptions}
					defaultExpenseCategoryId={defaultExpenseCategoryId}
					defaultIncomeCategoryId={defaultIncomeCategoryId}
					saving={updateTxn.isPending}
					onClose={() => setEditTarget(null)}
					onSave={(body) => {
						const { id: rowId, ...after } = body;
						const before = editBeforeFromRow(editTarget, after);
						updateTxn.mutate(body, {
							onSuccess: () => {
								pushHistory({ type: 'edit', id: rowId, before, after });
								toast.success('Transaction updated.');
								setEditTarget(null);
							},
							onError: () => toast.error('Could not update transaction.')
						});
					}}
				/>
				{deleteDialog}
				{composerModal}
			</>
		);
	}

	return (
		<div>
			<StickyPageChrome>
				<PageHeader
					title="Transactions"
					icon={ArrowLeftRight}
					description={
						balance ? (
							<span className="text-fg mt-0.5 flex flex-col items-start gap-0.5 tabular-nums">
								<span className="text-2xl font-bold tracking-tight sm:text-3xl">
									Balance <CostAmount value={balance.balance} className="text-fg font-bold" />
								</span>
								{hasUpcomingBalance(balance) ? (
									<span className="text-muted text-sm font-semibold sm:text-base">
										Projected{' '}
										<CostAmount
											value={balance.projected_balance}
											className="text-muted font-semibold"
										/>
									</span>
								) : null}
							</span>
						) : (
							'Income, expenses, and transfers.'
						)
					}
					className="mb-0"
					settingsShortcut
					actions={
						<div className="flex flex-col items-end gap-1.5">
							<div className="flex flex-wrap justify-end gap-2">
								<Button variant="secondary" onClick={() => setAccountsOpen(true)}>
									<BookUser size={16} /> Accounts
								</Button>
								{canEdit && (
									<Button variant="secondary" onClick={() => setMoveOpen(true)}>
										<ArrowLeftRight size={16} /> Move
									</Button>
								)}
								<Button variant="secondary" onClick={exportCsv} loading={csvBusy && !importDraft}>
									<FileDown size={16} /> Export
								</Button>
								{canEdit ? (
									<>
										<Button
											variant="secondary"
											onClick={() => fileInputRef.current?.click()}
											disabled={csvBusy}
										>
											<FileUp size={16} /> Import
										</Button>
										<input
											ref={fileInputRef}
											type="file"
											accept=".csv,text/csv,text/plain"
											className="hidden"
											onChange={onPickCsv}
										/>
										{!mobile && (
											<Button variant="secondary" onClick={() => setScanOpen(true)}>
												<ScanLine size={16} /> Scan
											</Button>
										)}
										<Button onClick={openNewTxn}>
											<Plus size={16} /> New
										</Button>
									</>
								) : null}
							</div>
							{walletBalanceChips.length > 0 ? (
								<span
									className="text-muted flex max-w-full flex-wrap items-baseline justify-end gap-x-2.5 gap-y-0.5 text-xs font-medium sm:text-sm"
									aria-label="Wallet balances"
								>
									{walletBalanceChips.map((src, i) => (
										<span key={src.id} className="inline-flex min-w-0 items-baseline gap-1">
											{i > 0 ? (
												<span className="text-muted/45 select-none" aria-hidden>
													·
												</span>
											) : null}
											<span className="truncate">{src.name}</span>
											<CostAmount
												value={src.balance}
												className="text-muted shrink-0 font-semibold"
											/>
										</span>
									))}
								</span>
							) : null}
						</div>
					}
				/>

				<ListToolbar
					search={search}
					onSearchChange={setSearch}
					searchPlaceholder="Search transactions…"
					leading={historyButtons}
					filters={[
						{
							key: 'horizon',
							label: 'When',
							value: filters.horizon || '',
							onChange: (v) => setFilter('horizon', v),
							options: [
								{ value: 'current', label: 'Current' },
								{ value: '', label: 'All' },
								{ value: 'upcoming', label: 'Upcoming' }
							]
						}
					]}
					trailing={viewToggle}
				/>
				<div ref={setSelectionBarSlot} className="empty:hidden" />
			</StickyPageChrome>

			{view === 'calendar' ? (
				<TransactionCalendarView
					anchor={calAnchor}
					grain={calGrain}
					onAnchorChange={setCalAnchor}
					onGrainChange={setCalGrain}
					transactions={calendarRows}
					loading={calendarLoading}
					error={calendarError}
					canEdit={canEdit}
					onReorder={canEdit ? reorderTxn : undefined}
					reorderingId={reorderingId}
				/>
			) : (
				<LoadingSwap loading={isLoading}>
					{isError ? (
						<EmptyState
							icon={ArrowLeftRight}
							title="Could not load transactions"
							description="Something went wrong while fetching your ledger."
						/>
					) : (
						<DataSheet
							rows={rows}
							columns={columns}
							ordering={ordering}
							defaultOrdering={DEFAULT_ORDERING}
							onOrderingChange={setOrdering}
							onCommit={commitCell}
							onAdd={canEdit ? openNewTxn : undefined}
							onRequestDelete={canEdit ? setDeleteTarget : undefined}
							onRequestDuplicate={canEdit ? duplicateTxn : undefined}
							onRequestReorder={canEdit ? reorderTxn : undefined}
							onRequestInfo={setInfoTarget}
							onBulkDelete={canEdit ? setBulkDeleteIds : undefined}
							onSelectionChange={onSelectionChange}
							selectionBarTarget={selectionBarSlot}
							selectable={canEdit}
							readOnly={!canEdit}
							adding={duplicating}
							saving={updateTxn.isPending || duplicating || reorderingId != null}
							pendingCells={pendingCells}
							autoEdit={autoEdit}
							addLabel="New transaction"
							emptyMessage="No transactions yet. Scan a receipt or add a transaction."
						/>
					)}
				</LoadingSwap>
			)}

			{deleteDialog}

			<Modal
				open={Boolean(bulkDeleteIds?.length)}
				onClose={() => !bulkDeleting && setBulkDeleteIds(null)}
				title="Delete selected"
				size="sm"
				footer={
					<>
						<Button
							variant="secondary"
							onClick={() => setBulkDeleteIds(null)}
							disabled={bulkDeleting}
						>
							Cancel
						</Button>
						<Button
							variant="danger"
							loading={bulkDeleting}
							onClick={async () => {
								setBulkDeleting(true);
								try {
									await Promise.all(bulkDeleteIds.map((id) => removeTxn.mutateAsync(id)));
									toast.success('Deleted.');
									setBulkDeleteIds(null);
									queryClient.invalidateQueries({ queryKey: ['finance-balance'] });
								} catch {
									toast.error('Could not delete some transactions.');
								} finally {
									setBulkDeleting(false);
								}
							}}
						>
							Delete {bulkDeleteIds?.length || 0}
						</Button>
					</>
				}
			>
				<p className="text-muted text-sm">
					Delete <span className="text-fg font-medium">{bulkDeleteIds?.length || 0}</span> selected
					transactions?
				</p>
			</Modal>

			<RecordInfoModal
				open={Boolean(infoTarget)}
				onClose={() => setInfoTarget(null)}
				title="Transaction"
				fields={infoFields(infoTarget)}
			/>

			<Modal
				open={Boolean(importDraft)}
				onClose={() => !csvBusy && setImportDraft(null)}
				title="Import transactions"
				size="xl"
				footer={
					<>
						<Button variant="secondary" onClick={() => setImportDraft(null)} disabled={csvBusy}>
							Cancel
						</Button>
						<Button variant="secondary" onClick={() => commitImport('append')} loading={csvBusy}>
							Add to ledger
						</Button>
						<Button variant="danger" onClick={() => commitImport('replace')} disabled={csvBusy}>
							Replace all
						</Button>
					</>
				}
			>
				{importDraft ? (
					<div className="space-y-3 text-sm">
						<p className="text-muted">
							<span className="text-fg font-medium">{importDraft.fileName}</span> has{' '}
							<span className="text-fg font-medium">{importDraft.transactions.length}</span>{' '}
							transaction
							{importDraft.transactions.length === 1 ? '' : 's'}
							{(() => {
								const items = importDraft.transactions.reduce(
									(sum, txn) => sum + (txn.items?.length || 0),
									0
								);
								return items ? ` and ${items} line item${items === 1 ? '' : 's'}` : '';
							})()}
							.
						</p>
						<p className="text-muted">
							<strong className="text-fg font-medium">Add to ledger</strong> keeps existing rows and
							creates these as new transactions. Categories are matched by name; unknown names use
							Other.
						</p>
						<p className="text-muted">
							<strong className="text-fg font-medium">Replace all</strong> imports first, then
							deletes every current transaction in this profile if every row succeeds. This cannot
							be undone.
						</p>
						{importDraft.warnings?.length ? (
							<p className="text-warning">
								{importDraft.warnings.length} parse warning
								{importDraft.warnings.length === 1 ? '' : 's'}: {importDraft.warnings[0]}
							</p>
						) : null}
						{csvProgress ? <p className="text-fg">{csvProgress}</p> : null}
					</div>
				) : null}
			</Modal>

			<AccountsInformationModal open={accountsOpen} onClose={() => setAccountsOpen(false)} />
			<MoveMoneyModal
				open={moveOpen}
				onClose={() => setMoveOpen(false)}
				sources={balance?.sources || sources}
			/>
			{composerModal}

			{!mobile && (
				<ReceiptImportModal
					open={scanOpen}
					onClose={() => setScanOpen(false)}
					categories={expenseCategories}
					incomeCategories={incomeCategories}
					onCommitted={async (created) => {
						const focusId = firstCommittedTransactionId(created);
						resetDefaultOrdering();
						if (focusId != null) setPendingFocusId(focusId);
						await queryClient.invalidateQueries({ queryKey: ['finance-transactions'] });
						queryClient.invalidateQueries({ queryKey: ['finance-transaction-suggestions'] });
						queryClient.invalidateQueries({ queryKey: ['finance-balance'] });
						queryClient.invalidateQueries({ queryKey: ['finance-analytics'] });
					}}
				/>
			)}
		</div>
	);
}

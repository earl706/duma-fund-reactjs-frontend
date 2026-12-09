import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { ChevronDown, ChevronUp, CopyPlus, ExternalLink, Info, Plus, Trash2 } from 'lucide-react';

import { Spinner } from './feedback';

import { cn, costParts } from '../../lib/format';
import { CategoryMultiSelect } from '../finance/CategoryMultiSelect';
import { InlineMoneyInput } from '../finance/MoneyField';
import { PurchaseTitleActions } from '../finance/PurchaseHint';
import { Button } from './Button';
import { Checkbox } from './Checkbox';
import { Select } from './Field';
import { Tooltip } from './Tooltip';

const STATUS_DOT = {
	active: 'bg-primary',
	archived: 'bg-muted'
};

function cashFlowDelta(row) {
	const amount = Number(row?.amount);
	if (!Number.isFinite(amount)) return null;
	// Internal wallet move: principal nets to zero; only fee is outflow.
	if (row.type === 'transfer_out' && row.to_source != null) {
		const fee = Number(row.fee) || 0;
		return fee > 0 ? -fee : 0;
	}
	if (row.type === 'income' || row.type === 'transfer_in') return amount;
	if (row.type === 'expense' || row.type === 'transfer_out') return -amount;
	return null;
}

function selectionCashFlow(rows, selectedIds) {
	let net = 0;
	let counted = 0;
	for (const row of rows) {
		if (!selectedIds.has(row.id)) continue;
		const delta = cashFlowDelta(row);
		if (delta == null) continue;
		net += delta;
		counted += 1;
	}
	if (!counted) return null;
	return Math.round(net * 100) / 100;
}

function selectionNetParts(net) {
	const { display, full, compact } = costParts(Math.abs(net));
	if (display === '—') return { display, tip: null };
	if (net === 0) return { display, tip: compact ? full : null };
	const prefix = net > 0 ? '+' : '−';
	return {
		display: `${prefix}${display}`,
		tip: compact ? `${prefix}${full}` : null
	};
}

function selectionNetTone(net) {
	if (net > 0) return 'text-success';
	if (net < 0) return 'text-danger';
	return 'text-muted';
}

function StatusDot({ status }) {
	const tone = STATUS_DOT[status] || 'bg-muted';
	return (
		<span
			className={cn('inline-block h-2 w-2 shrink-0 rounded-full', tone)}
			title={status ? status.charAt(0).toUpperCase() + status.slice(1) : 'Unknown'}
			aria-label={status || 'unknown'}
		/>
	);
}

const SHEET_ICON_BTN =
	'text-muted hover:text-fg hover:bg-surface-2 inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md disabled:pointer-events-none disabled:opacity-50';

/**
 * Fill handle outside cell overflow. Positioned imperatively via `handleRef`
 * so selection changes do not need a React re-render.
 */
function FillHandlePortal({ handleRef, onPointerDown }) {
	return createPortal(
		<span
			ref={handleRef}
			role="button"
			tabIndex={-1}
			hidden
			style={{ top: 0, left: 0, touchAction: 'none' }}
			className="border-primary bg-primary fixed z-[70] h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 cursor-crosshair rounded-full border-2"
			title="Drag to fill cells below"
			aria-label="Fill handle"
			onPointerDown={onPointerDown}
		/>,
		document.body
	);
}

/** Tailwind data-attribute highlight classes (toggled imperatively on select). */
const CELL_SEL_SURFACE =
	'data-[sheet-sel]:bg-primary/15 data-[sheet-sel]:ring-primary/35 data-[sheet-sel]:ring-1 data-[sheet-sel]:ring-inset';
const CELL_FILL_SURFACE =
	'data-[sheet-fill]:bg-primary/25 data-[sheet-fill]:ring-primary/50 data-[sheet-fill]:ring-1 data-[sheet-fill]:ring-inset';

const OVERLAY_PAD = 8;
const OVERLAY_ESTIMATE = 240;
const ATTACH_RESERVE = 240;
const BOTTOM_ROWS_FLIP = 8;
const NON_SORTABLE_TYPES = new Set(['actions', 'action-link']);

function columnSortKey(col) {
	if (!col || col.sortable === false || NON_SORTABLE_TYPES.has(col.type)) return null;
	return col.sortKey || col.key || null;
}

function parseOrdering(ordering) {
	if (!ordering) return { key: '', dir: null };
	// Multi-field defaults (e.g. -date_effective,-created_at): indicator uses the primary key.
	const primary = String(ordering).split(',')[0].trim();
	if (primary.startsWith('-')) return { key: primary.slice(1), dir: 'desc' };
	return { key: primary, dir: 'asc' };
}

/** none/other → asc → desc → defaultOrdering (default-desc columns flip to asc first). */
function nextOrdering(current, sortKey, defaultOrdering = '') {
	const asc = sortKey;
	const desc = `-${sortKey}`;
	const primary = String(current || '')
		.split(',')[0]
		.trim();
	if (primary === asc) return desc;
	if (primary === desc) {
		return current === defaultOrdering || primary === defaultOrdering ? asc : defaultOrdering;
	}
	return asc;
}

function SortIndicator({ direction }) {
	return (
		<span className="inline-flex shrink-0 flex-col leading-none" aria-hidden>
			<span className={cn('text-[7px]', direction === 'asc' ? 'text-fg' : 'text-muted/35')}>▲</span>
			<span className={cn('-mt-px text-[7px]', direction === 'desc' ? 'text-fg' : 'text-muted/35')}>
				▼
			</span>
		</span>
	);
}

/** Category / title-hint popovers leave the table so later rows cannot paint over them. */
function SheetOverlay({
	anchor,
	overlayRef,
	minWidth = 224,
	zIndex = 70,
	placement = 'cover',
	preferAbove = false,
	onMouseDown,
	children
}) {
	const [box, setBox] = useState(null);
	const nodeRef = useRef(null);
	const attach = placement === 'attach';

	const setNode = (el) => {
		nodeRef.current = el;
		if (typeof overlayRef === 'function') overlayRef(el);
		else if (overlayRef) overlayRef.current = el;
	};

	const place = useCallback(() => {
		if (!anchor) return;
		const rect = anchor.getBoundingClientRect();
		const viewW = window.innerWidth;
		const viewH = window.innerHeight;
		const width = Math.min(Math.max(rect.width, minWidth), viewW - OVERLAY_PAD * 2);
		const left = Math.min(Math.max(rect.left, OVERLAY_PAD), viewW - width - OVERLAY_PAD);
		const measured = nodeRef.current?.offsetHeight || 0;
		const height = measured || (attach ? ATTACH_RESERVE : OVERLAY_ESTIMATE);
		const gap = attach ? 4 : 0;
		const spaceBelow = attach ? viewH - rect.bottom - OVERLAY_PAD : viewH - rect.top - OVERLAY_PAD;
		const spaceAbove = attach ? rect.top - OVERLAY_PAD : rect.bottom - OVERLAY_PAD;
		const flipUp =
			(preferAbove && spaceAbove >= ATTACH_RESERVE) ||
			(height > spaceBelow && spaceAbove > spaceBelow);
		const maxH = attach
			? Math.max(OVERLAY_PAD, flipUp ? spaceAbove : spaceBelow)
			: viewH - OVERLAY_PAD * 2;
		let top = attach
			? flipUp
				? rect.top - Math.min(height, maxH) - gap
				: rect.bottom + gap
			: flipUp
				? rect.bottom - height
				: rect.top;
		if (top < OVERLAY_PAD) top = OVERLAY_PAD;
		if (top + height > viewH - OVERLAY_PAD)
			top = Math.max(OVERLAY_PAD, viewH - height - OVERLAY_PAD);
		setBox((prev) => {
			if (
				prev &&
				prev.top === top &&
				prev.left === left &&
				prev.width === width &&
				prev.maxHeight === maxH
			) {
				return prev;
			}
			return { top, left, width, maxHeight: maxH };
		});
	}, [anchor, attach, minWidth, preferAbove]);

	useLayoutEffect(() => {
		if (!anchor) {
			setBox(null);
			return;
		}
		place();
		const id = requestAnimationFrame(place);
		window.addEventListener('scroll', place, true);
		window.addEventListener('resize', place);
		return () => {
			cancelAnimationFrame(id);
			window.removeEventListener('scroll', place, true);
			window.removeEventListener('resize', place);
		};
	}, [anchor, place]);

	useLayoutEffect(() => {
		const node = nodeRef.current;
		if (!node || typeof ResizeObserver === 'undefined') return;
		const ro = new ResizeObserver(place);
		ro.observe(node);
		return () => ro.disconnect();
	}, [box, place]);

	if (!box || typeof document === 'undefined') return null;
	return createPortal(
		<div
			ref={setNode}
			className={cn(
				'fixed flex flex-col',
				attach ? 'overflow-auto' : 'border-primary bg-surface overflow-hidden border shadow-lg'
			)}
			style={{
				top: box.top,
				left: box.left,
				width: box.width,
				maxHeight: box.maxHeight,
				zIndex
			}}
			onMouseDown={onMouseDown}
		>
			{children}
		</div>,
		document.body
	);
}

/**
 * Spreadsheet-style data table.
 * Click a cell to select it; Shift+click extends the selection. Drag the fill
 * handle (bottom-right dot) vertically to copy the anchor cell's value down/up
 * the same column. Double-click to edit a single cell; Enter or blur commits;
 * Escape discards the draft and clears cell selection. Escape or pointer-down
 * outside the sheet clears a non-editing cell selection. Clicking another cell
 * while editing commits, then selects the new cell. Row checkboxes (optional)
 * support bulk delete and, when rows have amount + type, a signed cash-flow
 * net of the selection.
 *
 * Column type `qty-unit`: number + unit select in one cell. Commit sends
 * `{ id, field, value, patch: { [field]: qty, [unitKey]: unit } }`.
 * Column type `multi-select`: checkbox list (expense categories). Commit sends
 * `{ id, field, value, patch }` from `col.buildPatch(ids, primaryId)`.
 * Column type `actions`: `info` / `duplicate` / `delete` / `reorder` icon buttons.
 * `reorder` is ChevronUp/Down in one row; calls `onRequestReorder(row, 'up'|'down')`.
 * Optional `col.leading(row)` renders before those buttons (e.g. author
 * initials on shared profiles).
 * Expense category editor is portaled to document.body so later table rows and
 * the add-row footer cannot paint over it. Last eight rows (and cells with no
 * room below) open upward. Title columns with `purchaseHint` (boolean or
 * `(row) => boolean`) show compact purchase-history icons inline while editing.
 * Pass `ordering` + `onOrderingChange` to make data-column headers sortable
 * (Wikipedia-style arrows; third click returns to `defaultOrdering`).
 * Set `col.sortable = false` or use actions/action-link to skip a column;
 * `col.sortKey` overrides the API ordering field.
 * `onSelectionChange(ids)` reports checked row ids whenever selection changes.
 * Pass `selectionBarTarget` (DOM node) to portal the row-selection bar below a
 * page toolbar; omit it to keep the bar inline above the table.
 * `pendingCells` maps row id → column keys currently saving (spinner + muted cell).
 * `col.cornerBadge(row)` renders a non-layout absolute node (e.g. top-right icon)
 * inside the cell; the cell becomes `relative` and skips td-level truncate.
 * `col.truncate === false` skips td/content ellipsis (e.g. dual-tone Move amounts).
 */
export function DataSheet({
	rows,
	columns,
	onCommit,
	onAdd,
	onRequestDelete,
	onRequestDuplicate,
	onRequestInfo,
	onRequestReorder,
	onBulkDelete,
	onSelectionChange,
	selectable = false,
	adding = false,
	saving = false,
	/** Row id → column keys currently saving (shows cell spinner / muted value). */
	pendingCells = null,
	autoEdit = null,
	addLabel = 'Add row',
	emptyMessage = 'No rows yet. Add a row to get started.',
	rowLabel = (row) => row.title || 'row',
	compact = true,
	readOnly = false,
	ordering = '',
	defaultOrdering = '',
	onOrderingChange,
	/** Optional DOM node; portals the row-selection bar below a page toolbar. */
	selectionBarTarget = null
}) {
	const [edit, setEdit] = useState(null);
	const [draft, setDraft] = useState('');
	const [draftUnit, setDraftUnit] = useState('');
	const [selectedIds, setSelectedIds] = useState(() => new Set());
	const selectionAnchorRef = useRef(null);
	/** Cell selection lives in refs so highlight updates skip a full sheet re-render. */
	const cellAnchorRef = useRef(null);
	const cellFocusRef = useRef(null);
	const fillPreviewEndRef = useRef(null);
	const fillDragging = useRef(false);
	const sheetRootRef = useRef(null);
	const selectionBarRef = useRef(null);
	const fillHandleRef = useRef(null);
	const paintedSelRef = useRef([]);
	const paintedFillRef = useRef([]);
	const [overlayAnchor, setOverlayAnchor] = useState(null);
	const inputRef = useRef(null);
	const editorRef = useRef(null);
	const tableRef = useRef(null);
	const skipBlurAction = useRef(false);
	const editRef = useRef(null);
	const autoEditKey = useRef(null);
	editRef.current = edit;

	const canMutate = !readOnly;
	const sheetSelectable = selectable && canMutate;
	const sheetOnAdd = canMutate ? onAdd : undefined;
	const rowIds = useMemo(() => new Set(rows.map((r) => r.id)), [rows]);
	const editableKeys = new Set(
		canMutate ? columns.filter((c) => c.editable).map((c) => c.key) : []
	);

	const rowIndexById = useMemo(() => {
		const map = new Map();
		for (let i = 0; i < rows.length; i++) map.set(rows[i].id, i);
		return map;
	}, [rows]);
	const colIndexByKey = useMemo(() => {
		const map = new Map();
		for (let i = 0; i < columns.length; i++) map.set(columns[i].key, i);
		return map;
	}, [columns]);

	const rowIndex = useCallback((id) => rowIndexById.get(id) ?? -1, [rowIndexById]);
	const colIndex = useCallback((key) => colIndexByKey.get(key) ?? -1, [colIndexByKey]);

	const isFillableCell = (col) => col.editable || col.type === 'status-icon';

	const getCellSelection = useCallback(() => {
		const cellAnchor = cellAnchorRef.current;
		const cellFocus = cellFocusRef.current;
		if (!cellAnchor || !cellFocus) return null;
		const r1 = rowIndex(cellAnchor.rowId);
		const r2 = rowIndex(cellFocus.rowId);
		const c1 = colIndex(cellAnchor.colKey);
		const c2 = colIndex(cellFocus.colKey);
		if (r1 < 0 || r2 < 0 || c1 < 0 || c2 < 0) return null;
		return {
			minRow: Math.min(r1, r2),
			maxRow: Math.max(r1, r2),
			minCol: Math.min(c1, c2),
			maxCol: Math.max(c1, c2)
		};
	}, [rowIndex, colIndex]);

	const getFillPreview = useCallback(() => {
		const fillPreviewEnd = fillPreviewEndRef.current;
		const cellAnchor = cellAnchorRef.current;
		if (!fillPreviewEnd || !cellAnchor) return null;
		const r1 = rowIndex(cellAnchor.rowId);
		const r2 = rowIndex(fillPreviewEnd.rowId);
		if (r1 < 0 || r2 < 0) return null;
		return { minRow: Math.min(r1, r2), maxRow: Math.max(r1, r2), colKey: cellAnchor.colKey };
	}, [rowIndex]);

	const clearPaintedAttrs = (listRef, attr) => {
		for (const el of listRef.current) {
			el.removeAttribute(attr);
		}
		listRef.current = [];
	};

	const paintCellHighlights = useCallback(() => {
		const table = tableRef.current;
		clearPaintedAttrs(paintedSelRef, 'data-sheet-sel');
		clearPaintedAttrs(paintedFillRef, 'data-sheet-fill');

		const handle = fillHandleRef.current;
		const hideHandle = () => {
			if (handle) handle.hidden = true;
		};

		if (!table) {
			hideHandle();
			return;
		}

		const cellAnchor = cellAnchorRef.current;
		const selection = getCellSelection();
		const fillPreview = getFillPreview();
		const dragging = fillDragging.current;
		const fillColIndex = fillPreview ? colIndex(fillPreview.colKey) : -1;

		const mark = (rowId, colKey, attr, listRef) => {
			const el = table.querySelector(
				`tr[data-row-id="${CSS.escape(String(rowId))}"] td[data-col-key="${CSS.escape(String(colKey))}"]`
			);
			if (!el) return;
			el.setAttribute(attr, '');
			listRef.current.push(el);
		};

		if (fillPreview && dragging) {
			for (let r = fillPreview.minRow; r <= fillPreview.maxRow; r++) {
				const row = rows[r];
				if (row) mark(row.id, fillPreview.colKey, 'data-sheet-fill', paintedFillRef);
			}
		}

		if (selection) {
			for (let r = selection.minRow; r <= selection.maxRow; r++) {
				const row = rows[r];
				if (!row) continue;
				for (let c = selection.minCol; c <= selection.maxCol; c++) {
					const col = columns[c];
					if (!col) continue;
					if (
						fillPreview &&
						dragging &&
						c === fillColIndex &&
						r >= fillPreview.minRow &&
						r <= fillPreview.maxRow
					) {
						continue;
					}
					mark(row.id, col.key, 'data-sheet-sel', paintedSelRef);
				}
			}
		}

		// Keep handle visible while dragging — hiding it drops pointer capture and
		// cancels the gesture (especially touch). Park it on the preview end row.
		if (!cellAnchor || !selection || editRef.current) {
			hideHandle();
			return;
		}
		const anchorCol = colIndex(cellAnchor.colKey);
		if (anchorCol < selection.minCol || anchorCol > selection.maxCol) {
			hideHandle();
			return;
		}
		const col = columns.find((c) => c.key === cellAnchor.colKey);
		if (!col || !isFillableCell(col)) {
			hideHandle();
			return;
		}
		const handleRowIdx = dragging && fillPreview ? fillPreview.maxRow : selection.maxRow;
		const handleRowId = rows[handleRowIdx]?.id;
		if (handleRowId == null || !handle) {
			hideHandle();
			return;
		}
		const anchorEl = table.querySelector(
			`tr[data-row-id="${CSS.escape(String(handleRowId))}"] td[data-col-key="${CSS.escape(String(cellAnchor.colKey))}"]`
		);
		if (!anchorEl) {
			hideHandle();
			return;
		}
		const rect = anchorEl.getBoundingClientRect();
		handle.style.top = `${rect.bottom}px`;
		handle.style.left = `${rect.right}px`;
		handle.hidden = false;
	}, [getCellSelection, getFillPreview, colIndex, rows, columns]);

	const paintRef = useRef(paintCellHighlights);
	paintRef.current = paintCellHighlights;

	const clearCellSelection = () => {
		cellAnchorRef.current = null;
		cellFocusRef.current = null;
		fillPreviewEndRef.current = null;
		paintRef.current();
	};

	const rowIdAtClientY = useCallback((clientY) => {
		const table = tableRef.current;
		if (!table) return null;
		const rowEls = table.querySelectorAll('tbody tr[data-row-id]');
		for (const el of rowEls) {
			const rect = el.getBoundingClientRect();
			if (clientY >= rect.top && clientY <= rect.bottom) {
				return Number(el.dataset.rowId);
			}
		}
		return null;
	}, []);

	useLayoutEffect(() => {
		paintCellHighlights();
	}, [paintCellHighlights]);

	useEffect(() => {
		const onScrollOrResize = () => paintRef.current();
		window.addEventListener('scroll', onScrollOrResize, true);
		window.addEventListener('resize', onScrollOrResize);
		return () => {
			window.removeEventListener('scroll', onScrollOrResize, true);
			window.removeEventListener('resize', onScrollOrResize);
		};
	}, []);

	useEffect(() => {
		let changed = false;
		const a = cellAnchorRef.current;
		const f = cellFocusRef.current;
		if (a && !rowIds.has(a.rowId)) {
			cellAnchorRef.current = null;
			changed = true;
		}
		if (f && !rowIds.has(f.rowId)) {
			cellFocusRef.current = null;
			changed = true;
		}
		if (changed) paintRef.current();
	}, [rowIds]);

	useEffect(() => {
		setSelectedIds((prev) => {
			const next = new Set([...prev].filter((id) => rowIds.has(id)));
			return next.size === prev.size ? prev : next;
		});
	}, [rowIds]);

	useEffect(() => {
		onSelectionChange?.(Array.from(selectedIds));
	}, [selectedIds, onSelectionChange]);

	const allSelected = rows.length > 0 && rows.every((r) => selectedIds.has(r.id));
	const someSelected = rows.some((r) => selectedIds.has(r.id));
	const selectedNet = useMemo(() => selectionCashFlow(rows, selectedIds), [rows, selectedIds]);

	const toggleRow = (id, { shiftKey = false } = {}) => {
		setSelectedIds((prev) => {
			const ids = rows.map((r) => r.id);
			if (shiftKey && selectionAnchorRef.current != null) {
				const a = ids.indexOf(selectionAnchorRef.current);
				const b = ids.indexOf(id);
				if (a >= 0 && b >= 0) {
					const lo = Math.min(a, b);
					const hi = Math.max(a, b);
					const next = new Set(prev);
					for (const rowId of ids.slice(lo, hi + 1)) next.add(rowId);
					return next;
				}
			}
			selectionAnchorRef.current = id;
			const next = new Set(prev);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});
	};

	const toggleAll = () => {
		if (allSelected) {
			selectionAnchorRef.current = null;
			setSelectedIds(new Set());
			return;
		}
		selectionAnchorRef.current = rows[0]?.id ?? null;
		setSelectedIds(new Set(rows.map((r) => r.id)));
	};

	const getDraft = (row, field) => {
		const col = columns.find((c) => c.key === field);
		if (col?.getDraft) return col.getDraft(row);
		return row[field] != null ? String(row[field]) : '';
	};

	const getUnitDraft = (row, col) => {
		const unitKey = col?.unitKey || 'unit';
		if (col?.getUnitDraft) return col.getUnitDraft(row);
		return row[unitKey] != null ? String(row[unitKey]) : col?.unitOptions?.[0]?.value || '';
	};

	useEffect(() => {
		if (!autoEdit?.id || !autoEdit?.field || !autoEdit?.key) return;
		if (autoEditKey.current === autoEdit.key) return;
		const row = rows.find((r) => r.id === autoEdit.id);
		if (!row) return;
		autoEditKey.current = autoEdit.key;
		const col = columns.find((c) => c.key === autoEdit.field);
		setEdit({ id: autoEdit.id, field: autoEdit.field });
		setDraft(getDraft(row, autoEdit.field));
		if (col?.type === 'qty-unit') setDraftUnit(getUnitDraft(row, col));
		requestAnimationFrame(() => {
			document
				.querySelector(`[data-row-id="${CSS.escape(String(autoEdit.id))}"]`)
				?.scrollIntoView({ block: 'center', behavior: 'smooth' });
		});
		// eslint-disable-next-line react-hooks/exhaustive-deps -- only re-enter on autoEdit key / row presence
	}, [autoEdit, rows]);

	useEffect(() => {
		if (!edit) return;
		const el = inputRef.current;
		if (!el) return;
		el.focus();
		if (el.select) el.select();
	}, [edit]);

	useEffect(() => {
		if (!edit) setOverlayAnchor(null);
	}, [edit]);

	const startEdit = (row, field) => {
		if (!editableKeys.has(field) || saving) return;
		const col = columns.find((c) => c.key === field);
		if (col?.isEditable && !col.isEditable(row)) return;
		if (col?.type === 'txn-category' && row.type === 'transfer_in') return;
		if (col?.type === 'txn-category' && row.type === 'transfer_out') return;
		setEdit({ id: row.id, field });
		setDraft(getDraft(row, field));
		if (col?.type === 'qty-unit') setDraftUnit(getUnitDraft(row, col));
	};

	const cancelEdit = () => {
		setEdit(null);
		setDraft('');
		setDraftUnit('');
	};

	const discardEdit = () => {
		cancelEdit();
		clearCellSelection();
	};

	const commitForRow = (targetRow, field, nextValue, nextUnit, col) => {
		if (col?.type === 'qty-unit') {
			const unitKey = col.unitKey || 'unit';
			const qtyNormalized = String(nextValue).trim();
			const prevQty = getDraft(targetRow, field);
			const prevUnit = getUnitDraft(targetRow, col);
			if (col.required && !qtyNormalized) return;
			if (String(qtyNormalized) === String(prevQty) && String(nextUnit) === String(prevUnit))
				return;
			onCommit?.({
				id: targetRow.id,
				field,
				value: qtyNormalized,
				patch: { [field]: qtyNormalized, [unitKey]: nextUnit }
			});
			return;
		}

		if (
			col?.type === 'multi-select' ||
			(col?.type === 'txn-category' && targetRow.type === 'expense')
		) {
			let parsed = nextValue;
			if (typeof nextValue === 'string') {
				try {
					parsed = JSON.parse(nextValue);
				} catch {
					return;
				}
			}
			const ids = (parsed?.ids || []).map(Number);
			const primaryId = parsed?.primaryId != null ? Number(parsed.primaryId) : ids[0];
			const prevRaw = getDraft(targetRow, field);
			let prevObj = { ids: [] };
			try {
				prevObj = JSON.parse(prevRaw || '{"ids":[]}');
			} catch {
				/* ignore */
			}
			if (
				JSON.stringify({ ids, primaryId }) ===
				JSON.stringify({ ids: prevObj.ids, primaryId: prevObj.primaryId })
			) {
				return;
			}
			if (col.required && !ids.length) return;
			const patch = col.buildPatch
				? col.buildPatch(ids, primaryId, targetRow)
				: { category: primaryId, categories: ids };
			onCommit?.({ id: targetRow.id, field, value: ids, patch });
			return;
		}

		if (col?.type === 'txn-category' && targetRow.type === 'income') {
			const shouldTrim = true;
			const normalized = shouldTrim ? String(nextValue).trim() : nextValue;
			const prev = getDraft(targetRow, field);
			if (col?.required && !String(normalized).trim()) return;
			if (String(normalized) === String(prev)) return;
			onCommit?.({
				id: targetRow.id,
				field,
				value: normalized,
				patch: { category: Number(normalized) }
			});
			return;
		}

		const shouldTrim = col?.inputType !== 'number';
		const normalized = shouldTrim ? String(nextValue).trim() : nextValue;
		const prev = getDraft(targetRow, field);
		if (col?.required && !String(normalized).trim()) return;
		if (String(normalized) === String(prev)) return;
		onCommit?.({ id: targetRow.id, field, value: normalized });
	};

	const applyFill = (source, end) => {
		if (!source || !end || saving) return;
		const col = columns.find((c) => c.key === source.colKey);
		if (!col || !isFillableCell(col)) return;
		const sourceRow = rows.find((r) => r.id === source.rowId);
		if (!sourceRow) return;

		const r1 = rowIndex(source.rowId);
		const r2 = rowIndex(end.rowId);
		if (r1 < 0 || r2 < 0) return;

		const minR = Math.min(r1, r2);
		const maxR = Math.max(r1, r2);
		const sourceValue = getDraft(sourceRow, source.colKey);
		const sourceUnit = col.type === 'qty-unit' ? getUnitDraft(sourceRow, col) : undefined;

		for (let i = minR; i <= maxR; i++) {
			const targetRow = rows[i];
			commitForRow(targetRow, source.colKey, sourceValue, sourceUnit, col);
		}

		cellFocusRef.current = { rowId: end.rowId, colKey: source.colKey };
		paintRef.current();
	};

	const startFillDrag = (e) => {
		if (e.pointerType === 'mouse' && e.button !== 0) return;
		e.preventDefault();
		e.stopPropagation();
		const cellAnchor = cellAnchorRef.current;
		if (!cellAnchor || saving) return;
		const col = columns.find((c) => c.key === cellAnchor.colKey);
		if (!col || !isFillableCell(col)) return;

		const source = { ...cellAnchor };
		const handleEl = e.currentTarget;
		// Capture before paint so the gesture survives handle repositioning.
		try {
			handleEl?.setPointerCapture?.(e.pointerId);
		} catch {
			/* ignore */
		}

		fillDragging.current = true;
		fillPreviewEndRef.current = source;
		paintRef.current();

		const onMove = (ev) => {
			const rowId = rowIdAtClientY(ev.clientY);
			if (rowId == null) return;
			const end = { rowId, colKey: source.colKey };
			fillPreviewEndRef.current = end;
			cellFocusRef.current = end;
			paintRef.current();
		};

		const onUp = (ev) => {
			document.removeEventListener('pointermove', onMove);
			document.removeEventListener('pointerup', onUp);
			document.removeEventListener('pointercancel', onUp);
			try {
				if (handleEl?.hasPointerCapture?.(ev.pointerId)) {
					handleEl.releasePointerCapture(ev.pointerId);
				}
			} catch {
				/* ignore */
			}
			fillDragging.current = false;
			const rowId = rowIdAtClientY(ev.clientY);
			const end =
				rowId != null ? { rowId, colKey: source.colKey } : fillPreviewEndRef.current || source;
			fillPreviewEndRef.current = null;
			applyFill(source, end);
			paintRef.current();
		};

		document.addEventListener('pointermove', onMove);
		document.addEventListener('pointerup', onUp);
		document.addEventListener('pointercancel', onUp);
	};

	const commitEdit = (overrideValue, overrideUnit) => {
		if (!edit) return;
		const row = rows.find((r) => r.id === edit.id);
		if (!row) {
			cancelEdit();
			return;
		}
		const col = columns.find((c) => c.key === edit.field);
		const nextValue = overrideValue !== undefined ? overrideValue : draft;
		const nextUnit = overrideUnit !== undefined ? overrideUnit : draftUnit;

		if (col?.type === 'qty-unit') {
			const qtyNormalized = String(nextValue).trim();
			if (col.required && !qtyNormalized) {
				cancelEdit();
				return;
			}
		} else if (col?.type === 'multi-select') {
			// committed via Done / onChange apply
		} else {
			const shouldTrim = col?.inputType !== 'number';
			const normalized = shouldTrim ? String(nextValue).trim() : nextValue;
			if (col?.required && !String(normalized).trim()) {
				cancelEdit();
				return;
			}
		}

		commitForRow(row, edit.field, nextValue, nextUnit, col);
		cancelEdit();
	};

	const commitEditRef = useRef(commitEdit);
	commitEditRef.current = commitEdit;

	const handleCellSelect = (e, row, col) => {
		if (fillDragging.current) return;
		const leavingEdit = Boolean(edit);
		if (leavingEdit) {
			// Suppress blur commit; flush selection first, then commit after paint.
			skipBlurAction.current = true;
		}
		if (isFillableCell(col)) {
			const point = { rowId: row.id, colKey: col.key };
			if (e.shiftKey && cellAnchorRef.current) {
				cellFocusRef.current = point;
			} else {
				cellAnchorRef.current = point;
				cellFocusRef.current = point;
			}
			// Imperative highlight — avoids re-rendering every row/cell.
			paintRef.current();
		}
		if (leavingEdit) {
			requestAnimationFrame(() => {
				commitEditRef.current();
			});
		}
	};

	const onKeyDown = (e) => {
		if (e.key === 'Enter') {
			e.preventDefault();
			skipBlurAction.current = true;
			commitEdit();
		} else if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			skipBlurAction.current = true;
			discardEdit();
		}
	};

	const onBlur = (e) => {
		if (skipBlurAction.current) {
			skipBlurAction.current = false;
			return;
		}
		if (editorRef.current?.contains(e.relatedTarget)) return;
		commitEdit();
	};

	useEffect(() => {
		const onWindowKeyDown = (e) => {
			if (e.key !== 'Escape') return;
			if (editRef.current) {
				// Overlay editors (categories) may not route Escape through onKeyDown.
				e.preventDefault();
				skipBlurAction.current = true;
				setEdit(null);
				setDraft('');
				setDraftUnit('');
				clearCellSelection();
				return;
			}
			clearCellSelection();
		};
		const onDocPointerDown = (e) => {
			if (editRef.current) return;
			// Fill handle is portaled to document.body — not under sheetRoot.
			const handle = fillHandleRef.current;
			if (handle && (e.target === handle || handle.contains(e.target))) return;
			// Selection bar may be portaled below the page toolbar, outside sheetRoot.
			const selectionBar = selectionBarRef.current;
			if (selectionBar && selectionBar.contains(e.target)) return;
			const root = sheetRootRef.current;
			if (!root || root.contains(e.target)) return;
			clearCellSelection();
		};
		window.addEventListener('keydown', onWindowKeyDown);
		document.addEventListener('pointerdown', onDocPointerDown, true);
		return () => {
			window.removeEventListener('keydown', onWindowKeyDown);
			document.removeEventListener('pointerdown', onDocPointerDown, true);
		};
	}, []);

	const isEditing = (rowId, field) => edit?.id === rowId && edit?.field === field;

	const isCellPending = (rowId, colKey) => {
		if (!pendingCells) return false;
		const fields = pendingCells[rowId] ?? pendingCells[String(rowId)];
		return Array.isArray(fields) && fields.includes(colKey);
	};

	const rowHasPending = (rowId) => {
		if (!pendingCells) return false;
		const fields = pendingCells[rowId] ?? pendingCells[String(rowId)];
		return Array.isArray(fields) && fields.length > 0;
	};

	const displayCell = (row, col) => {
		if (col.type === 'status-icon') {
			return <StatusDot status={row[col.key]} />;
		}
		if (col.render) return col.render(row);
		const raw = col.getDisplay ? col.getDisplay(row) : row[col.key];
		if (raw == null || raw === '') return <span className="text-muted/50">—</span>;
		return raw;
	};

	const cellText = compact ? 'text-xs' : 'text-sm';
	const headText = compact ? 'text-[10px]' : 'text-xs';
	const cellPad = compact ? 'px-1.5 py-0.5' : 'px-2 py-2';
	const headPad = compact ? 'px-1.5 py-1' : 'px-2 py-2';

	const renderActions = (row, col) => {
		const actions = col.actions || (col.type === 'action-delete' ? ['delete'] : []);
		const leading = typeof col.leading === 'function' ? col.leading(row) : col.leading;
		const reorderBusy = saving || adding || pendingCells?.[row.id]?.includes?.('day_order');
		const canReorder = canMutate && actions.includes('reorder') && onRequestReorder;
		return (
			<td key={col.key} className={cn('px-0.5 py-0.5', col.className)}>
				<div className="flex items-center justify-center gap-0.5">
					{canReorder ? (
						<div
							className={cn(
								'flex items-center gap-0.5 transition-opacity',
								// Hover devices: reveal on row hover/focus. Touch (no hover): always visible.
								'opacity-100',
								'[@media(hover:hover)]:opacity-0',
								'[@media(hover:hover)]:group-hover/row:opacity-100',
								'[@media(hover:hover)]:group-focus-within/row:opacity-100'
							)}
						>
							<button
								type="button"
								className={SHEET_ICON_BTN}
								onClick={() => onRequestReorder(row, 'up')}
								disabled={reorderBusy}
								aria-label={`Move ${rowLabel(row)} up`}
								title="Move up"
							>
								<ChevronUp size={14} />
							</button>
							<button
								type="button"
								className={SHEET_ICON_BTN}
								onClick={() => onRequestReorder(row, 'down')}
								disabled={reorderBusy}
								aria-label={`Move ${rowLabel(row)} down`}
								title="Move down"
							>
								<ChevronDown size={14} />
							</button>
						</div>
					) : null}
					{leading}
					{actions.includes('info') && (
						<button
							type="button"
							className={SHEET_ICON_BTN}
							onClick={() => onRequestInfo?.(row)}
							aria-label={`Info for ${rowLabel(row)}`}
						>
							<Info size={14} />
						</button>
					)}
					{canMutate && actions.includes('duplicate') && (
						<button
							type="button"
							className={SHEET_ICON_BTN}
							onClick={() => onRequestDuplicate?.(row)}
							disabled={adding || saving}
							aria-label={`Duplicate ${rowLabel(row)}`}
						>
							<CopyPlus size={14} />
						</button>
					)}
					{canMutate && actions.includes('delete') && (
						<button
							type="button"
							className={SHEET_ICON_BTN}
							onClick={() => onRequestDelete?.(row)}
							aria-label={`Delete ${rowLabel(row)}`}
						>
							<Trash2 size={14} />
						</button>
					)}
				</div>
			</td>
		);
	};

	const selectionBar =
		sheetSelectable && selectedIds.size > 0 ? (
			<div
				ref={selectionBarRef}
				className={cn(
					'border-line bg-surface-2 flex flex-wrap items-center gap-2',
					selectionBarTarget ? 'rounded-md border px-2.5 py-2' : 'border-b px-2 py-1.5'
				)}
			>
				<span className={cn('text-muted', cellText)}>{selectedIds.size} selected</span>
				{selectedNet != null &&
					(() => {
						const net = selectionNetParts(selectedNet);
						const label = (
							<span
								className={cn(
									'font-semibold tabular-nums',
									cellText,
									selectionNetTone(selectedNet)
								)}
							>
								{net.display}
							</span>
						);
						return net.tip ? <Tooltip content={net.tip}>{label}</Tooltip> : label;
					})()}
				{onBulkDelete && (
					<Button
						variant="danger"
						size="sm"
						className="h-7 text-xs"
						onClick={() => onBulkDelete(Array.from(selectedIds))}
					>
						Delete selected
					</Button>
				)}
				<Button
					variant="ghost"
					size="sm"
					className="text-muted h-7 text-xs"
					onClick={() => {
						selectionAnchorRef.current = null;
						setSelectedIds(new Set());
					}}
				>
					Clear
				</Button>
			</div>
		) : null;

	return (
		<div ref={sheetRootRef} className="border-line bg-surface overflow-hidden rounded-md border">
			{selectionBar &&
				(selectionBarTarget
					? createPortal(selectionBar, selectionBarTarget)
					: selectionBar)}
			<table ref={tableRef} className={cn('w-full table-fixed border-collapse', cellText)}>
				<thead>
					<tr className="bg-surface-2 border-line border-b">
						{sheetSelectable && (
							<th scope="col" className={cn('w-8', headPad)}>
								<Checkbox
									size="sm"
									checked={allSelected}
									indeterminate={someSelected && !allSelected}
									onChange={toggleAll}
									aria-label="Select all rows"
								/>
							</th>
						)}
						{columns.map((col) => {
							const sortKey = onOrderingChange ? columnSortKey(col) : null;
							const { key: activeKey, dir } = parseOrdering(ordering);
							const active = Boolean(sortKey && activeKey === sortKey);
							const ariaSort = !sortKey
								? undefined
								: active
									? dir === 'desc'
										? 'descending'
										: 'ascending'
									: 'none';
							const sortLabel = col.label || col.key;
							return (
								<th
									key={col.key}
									scope="col"
									aria-sort={ariaSort}
									className={cn(
										'text-muted font-semibold tracking-wide uppercase',
										headText,
										headPad,
										col.align === 'right' && 'text-right',
										col.className
									)}
								>
									{sortKey ? (
										<button
											type="button"
											className={cn(
												'inline-flex max-w-full cursor-pointer items-center gap-0.5 select-none',
												col.align === 'right' && 'ml-auto',
												active ? 'text-fg' : 'hover:text-fg'
											)}
											onClick={() =>
												onOrderingChange(nextOrdering(ordering, sortKey, defaultOrdering))
											}
											aria-label={`Sort by ${sortLabel}`}
										>
											{col.label ? <span className="min-w-0 truncate">{col.label}</span> : null}
											<SortIndicator direction={active ? dir : null} />
										</button>
									) : (
										<span className="truncate">{col.label}</span>
									)}
								</th>
							);
						})}
					</tr>
				</thead>
				<tbody>
					{rows.length === 0 ? (
						<tr>
							<td
								colSpan={columns.length + (sheetSelectable ? 1 : 0)}
								className="text-muted px-3 py-8 text-center text-sm"
							>
								{emptyMessage}
							</td>
						</tr>
					) : (
						rows.map((row) => {
							const selected = selectedIds.has(row.id);
							const pendingRow = rowHasPending(row.id);
							return (
								<tr
									key={row.id}
									data-row-id={row.id}
									aria-busy={pendingRow || undefined}
									className={cn(
										'group/row border-line border-b transition-colors duration-200 last:border-b-0',
										selected ? 'bg-primary/8' : 'hover:bg-surface-2/60',
										pendingRow && 'bg-primary/[0.04]'
									)}
								>
									{sheetSelectable && (
										<td className={cn('w-8 text-center', cellPad)}>
											<Checkbox
												size="sm"
												onChange={(e) =>
													toggleRow(row.id, { shiftKey: e.nativeEvent.shiftKey })
												}
												checked={selected}
												aria-label={`Select ${rowLabel(row)}`}
											/>
										</td>
									)}
									{columns.map((col) => {
										if (col.type === 'actions' || col.type === 'action-delete') {
											return renderActions(row, col);
										}

										if (col.type === 'action-link') {
											const to = col.linkTo?.(row);
											return (
												<td
													key={col.key}
													className={cn('px-0.5 py-0.5 text-center', col.className)}
												>
													{to ? (
														<Link
															to={to}
															className="text-muted hover:text-fg hover:bg-surface-2 inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md"
															aria-label={col.linkAriaLabel?.(row) || `Open ${rowLabel(row)}`}
														>
															<ExternalLink size={14} />
														</Link>
													) : null}
												</td>
											);
										}

										if (isEditing(row.id, col.key)) {
											const inputType = col.inputType || 'text';

											if (col.type === 'qty-unit') {
												return (
													<td key={col.key} className={cn('p-0', col.className)}>
														<div
															ref={editorRef}
															className="border-primary flex h-7 w-full items-stretch border"
														>
															<InlineMoneyInput
																id={`sheet-${row.id}-${col.key}`}
																label={col.label || 'Quantity'}
																inputRef={inputRef}
																value={draft}
																onChange={(e) => setDraft(e.target.value)}
																onApply={(v) => setDraft(v)}
																onKeyDown={onKeyDown}
																onBlur={onBlur}
																onBeforeOpen={() => {
																	skipBlurAction.current = true;
																}}
																min={col.min ?? '0'}
																step={col.step ?? '0.01'}
																className="min-w-0 flex-1"
																inputClassName="bg-surface text-fg h-full min-w-0 border-0 pr-1.5 text-right text-xs tabular-nums focus:outline-none"
																aria-label="Quantity"
															/>
															<Select
																variant="compact"
																className="w-14 shrink-0 rounded-none border-0 border-l text-[10px]"
																value={draftUnit}
																triggerRef={inputRef}
																onChange={(e) => {
																	skipBlurAction.current = true;
																	commitEdit(draft, e.target.value);
																}}
																onKeyDown={onKeyDown}
																onBlur={onBlur}
																aria-label="Unit"
															>
																{(col.unitOptions || []).map((opt) => (
																	<option key={opt.value} value={opt.value}>
																		{opt.label}
																	</option>
																))}
															</Select>
														</div>
													</td>
												);
											}

											const isCategoryOverlay =
												col.type === 'multi-select' ||
												(col.type === 'txn-category' && row.type === 'expense');
											const wantsPurchaseHint =
												typeof col.purchaseHint === 'function'
													? col.purchaseHint(row)
													: Boolean(col.purchaseHint);
											const isTitleHint = Boolean(wantsPurchaseHint && inputType === 'text');
											const usesOverlay = isCategoryOverlay;
											const preferAbove = rowIndex(row.id) >= rows.length - BOTTOM_ROWS_FLIP;

											return (
												<td
													key={col.key}
													ref={usesOverlay ? setOverlayAnchor : undefined}
													className={cn('relative p-0', col.className)}
												>
													{isCategoryOverlay ? (
														<>
															<div className="h-7" />
															<SheetOverlay
																anchor={overlayAnchor}
																overlayRef={editorRef}
																minWidth={360}
																preferAbove={preferAbove}
																onMouseDown={() => {
																	skipBlurAction.current = true;
																}}
															>
																<CategoryMultiSelect
																	className="min-h-0 flex-1"
																	gridClassName="max-h-48"
																	options={(col.expenseOptions || col.options || []).map((o) => o)}
																	max={col.maxSelections || 5}
																	value={(() => {
																		try {
																			return JSON.parse(draft || '{"ids":[]}').ids || [];
																		} catch {
																			return [];
																		}
																	})()}
																	primaryId={(() => {
																		try {
																			return JSON.parse(draft || '{}').primaryId ?? null;
																		} catch {
																			return null;
																		}
																	})()}
																	onChange={({ ids, primaryId }) => {
																		setDraft(JSON.stringify({ ids, primaryId }));
																	}}
																/>
																<div className="border-line flex shrink-0 justify-end gap-1 border-t px-1.5 py-1">
																	<Button
																		variant="ghost"
																		size="sm"
																		className="h-6 text-[10px]"
																		onClick={() => {
																			skipBlurAction.current = true;
																			cancelEdit();
																		}}
																	>
																		Cancel
																	</Button>
																	<Button
																		size="sm"
																		className="h-6 text-[10px]"
																		onClick={() => {
																			skipBlurAction.current = true;
																			commitEdit();
																		}}
																	>
																		Done
																	</Button>
																</div>
															</SheetOverlay>
														</>
													) : col.type === 'select' ||
													  col.type === 'status-icon' ||
													  (col.type === 'txn-category' && row.type === 'income') ? (
														<Select
															variant="compact"
															className="border-primary h-7 w-full rounded-none"
															value={draft}
															triggerRef={inputRef}
															onChange={(e) => {
																skipBlurAction.current = true;
																commitEdit(e.target.value);
															}}
															onKeyDown={onKeyDown}
															onBlur={onBlur}
															aria-label={col.label || col.key}
														>
															{(col.type === 'txn-category'
																? col.incomeOptions || []
																: col.options || []
															).map((opt) => (
																<option key={opt.value} value={opt.value}>
																	{opt.label}
																</option>
															))}
														</Select>
													) : inputType === 'number' ? (
														<div ref={editorRef} className="h-7 w-full">
															<InlineMoneyInput
																id={`sheet-${row.id}-${col.key}`}
																label={col.label || col.key}
																inputRef={inputRef}
																value={draft}
																onChange={(e) => setDraft(e.target.value)}
																onApply={(v) => setDraft(v)}
																onKeyDown={onKeyDown}
																onBlur={onBlur}
																onBeforeOpen={() => {
																	skipBlurAction.current = true;
																}}
																min={col.min ?? '0'}
																step={col.step ?? '0.01'}
																className="h-7 w-full"
																inputClassName={cn(
																	'border-primary bg-surface text-fg h-7 w-full border pr-1.5 text-xs focus:outline-none',
																	col.align === 'right' && 'text-right tabular-nums'
																)}
															/>
														</div>
													) : (
														<div className="flex h-7 w-full min-w-0 items-stretch">
															<input
																ref={inputRef}
																type={inputType}
																className={cn(
																	'border-primary bg-surface text-fg h-7 min-w-0 flex-1 border px-1.5 text-xs focus:outline-none',
																	col.align === 'right' && 'text-right tabular-nums'
																)}
																value={draft}
																onChange={(e) => setDraft(e.target.value)}
																onKeyDown={onKeyDown}
																onBlur={onBlur}
															/>
															{isTitleHint && (
																<div className="border-primary flex h-7 shrink-0 items-center gap-0 border border-l-0 px-0.5 empty:hidden">
																	<PurchaseTitleActions
																		query={draft}
																		preventFocusLoss
																		buttonClassName="h-6 w-6"
																		iconSize={13}
																	/>
																</div>
															)}
														</div>
													)}
												</td>
											);
										}

										const shown = displayCell(row, col);
										const cellPending = isCellPending(row.id, col.key);
										const cornerBadge = col.cornerBadge?.(row) ?? null;
										const allowTruncate = col.truncate !== false;
										const fillable = isFillableCell(col);
										const titleText = cellPending
											? 'Saving…'
											: fillable
												? 'Click to select · double-click to edit · drag fill handle to copy down'
												: col.type === 'status-icon'
													? row[col.key]
													: undefined;

										return (
											<td
												key={col.key}
												data-col-key={col.key}
												aria-busy={cellPending || undefined}
												className={cn(
													'text-fg transition-opacity duration-200 select-none',
													// truncate → overflow:hidden clips the fill handle; keep ellipsis on inner span
													allowTruncate && !cornerBadge && 'truncate',
													(cellPending || cornerBadge) && 'relative',
													cellPad,
													col.align === 'right' && 'text-right tabular-nums',
													fillable && !cellPending && 'hover:bg-primary/5 cursor-cell',
													fillable && CELL_SEL_SURFACE,
													fillable && CELL_FILL_SURFACE,
													cellPending && 'bg-primary/10',
													!col.editable && col.type !== 'status-icon' && 'text-muted',
													col.type === 'status-icon' && 'text-center',
													col.className
												)}
												onMouseDown={(e) => {
													if (e.shiftKey) e.preventDefault();
													handleCellSelect(e, row, col);
												}}
												onDoubleClick={() => !cellPending && startEdit(row, col.key)}
												title={titleText}
											>
												<span
													className={cn(
														'inline-flex max-w-full items-center gap-1 transition-opacity duration-200',
														cellPending && 'opacity-55',
														col.align === 'right' && 'w-full justify-end'
													)}
												>
													{cellPending && <Spinner size={12} alt="" />}
													<span className={cn('min-w-0', allowTruncate && 'truncate')}>
														{shown}
													</span>
												</span>
												{cornerBadge}
											</td>
										);
									})}
								</tr>
							);
						})
					)}
				</tbody>
			</table>
			{sheetOnAdd && (
				<div className="border-line bg-surface-2/40 flex border-t px-2 py-1">
					<Button
						variant="ghost"
						size="sm"
						className="text-muted hover:text-fg h-7 text-xs"
						onClick={sheetOnAdd}
						loading={adding}
						disabled={adding}
					>
						<Plus size={14} /> {addLabel}
					</Button>
				</div>
			)}
			<FillHandlePortal handleRef={fillHandleRef} onPointerDown={startFillDrag} />
		</div>
	);
}

import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronRight, Pencil } from 'lucide-react';

import { sourceSelectOptions } from '../../lib/balanceSources';
import { cn, formatCostFull, formatDateLong, parseDateShort } from '../../lib/format';
import { Button, Input, Modal, Select } from '../ui';
import {
	CategoryMultiSelect,
	expenseCategoryOptions,
	formatCategoryTags,
	MAX_EXPENSE_CATEGORIES
} from './CategoryMultiSelect';
import { MoneyField } from './MoneyField';
import { PurchaseTitleActions } from './PurchaseHint';
import { TransactionSuggestionInput } from './TransactionSuggestionInput';
import { TypeGlyph } from './txnDisplay';

const TYPE_OPTIONS = [
	{ value: 'expense', label: 'Expense', description: 'Money going out' },
	{ value: 'income', label: 'Income', description: 'Money coming in' },
	{ value: 'transfer_in', label: 'Transfer in', description: 'Moved into an account' },
	{ value: 'transfer_out', label: 'Transfer out', description: 'Moved out of an account' }
];

const STATUS_OPTIONS = [
	{ value: 'active', label: 'Active' },
	{ value: 'archived', label: 'Archived' }
];

const KBD_CLASS =
	'border-line bg-surface text-muted rounded-sm border px-1 py-0.5 font-mono text-[10px] leading-none';

const STEP_LABELS = {
	type: 'Type',
	amount: 'Amount',
	title: 'Title',
	merchant: 'Store',
	category: 'Category',
	source: 'Source',
	to_source: 'Destination',
	fee: 'Fee',
	date_effective: 'Date',
	details: 'Details'
};

function todayISO() {
	const d = new Date();
	const y = d.getFullYear();
	const m = String(d.getMonth() + 1).padStart(2, '0');
	const day = String(d.getDate()).padStart(2, '0');
	return `${y}-${m}-${day}`;
}

function stepsFor(type, toSource) {
	const steps = ['type', 'amount', 'title'];
	if (type === 'expense' || type === 'income') steps.push('merchant', 'category');
	steps.push('source');
	if (type === 'transfer_out') {
		steps.push('to_source');
		if (String(toSource || '').trim()) steps.push('fee');
	}
	steps.push('date_effective', 'details', 'review');
	return steps;
}

function seedForm({
	initial,
	defaultSourceId,
	defaultExpenseCategoryId,
	defaultIncomeCategoryId
}) {
	const type = initial?.type || 'expense';
	const initialSource = initial?.source != null ? String(initial.source) : '';
	const source = initialSource || (defaultSourceId != null ? String(defaultSourceId) : '');

	let categoryIds = [];
	let primaryCategoryId = null;
	if (type === 'expense') {
		const raw = initial
			? Array.isArray(initial.categories) && initial.categories.length
				? initial.categories
				: initial.category != null
					? [initial.category]
					: []
			: defaultExpenseCategoryId != null
				? [defaultExpenseCategoryId]
				: [];
		categoryIds = raw.map(Number).filter((n) => Number.isFinite(n));
		const primary = initial?.category != null ? Number(initial.category) : null;
		primaryCategoryId =
			primary != null && categoryIds.includes(primary) ? primary : (categoryIds[0] ?? null);
	}

	let incomeCategory = '';
	if (type === 'income') {
		if (initial?.category != null) incomeCategory = String(initial.category);
		else if (defaultIncomeCategoryId != null) incomeCategory = String(defaultIncomeCategoryId);
	}

	return {
		type,
		amount: initial?.amount != null ? String(initial.amount) : '',
		title: initial?.title || '',
		merchant: initial?.merchant || '',
		source,
		categoryIds,
		primaryCategoryId,
		incomeCategory,
		to_source: initial?.to_source != null ? String(initial.to_source) : '',
		fee: initial?.fee != null ? String(initial.fee) : '0.00',
		date_effective: parseDateShort(initial?.date_effective) || todayISO(),
		note: initial?.note || '',
		status: initial?.status || 'active',
		is_partial: Boolean(initial?.is_partial)
	};
}

function buildInitialSession({
	initial,
	mode,
	defaultSourceId,
	defaultExpenseCategoryId,
	defaultIncomeCategoryId
}) {
	const form = seedForm({
		initial,
		defaultSourceId,
		defaultExpenseCategoryId,
		defaultIncomeCategoryId
	});
	const steps = stepsFor(form.type, form.to_source);
	return {
		form,
		stepKey: mode === 'duplicate' ? 'review' : steps[0],
		visited:
			mode === 'duplicate' ? new Set(steps.filter((k) => k !== 'review')) : new Set()
	};
}

function validateStep(key, form) {
	switch (key) {
		case 'amount': {
			if (form.amount === '' || form.amount == null) return 'Enter an amount.';
			const n = Number(form.amount);
			if (!Number.isFinite(n) || n < 0) return 'Enter a valid amount.';
			return null;
		}
		case 'category': {
			if (form.type === 'expense' && !form.categoryIds.length) {
				return 'Choose at least one category.';
			}
			if (form.type === 'income' && !form.incomeCategory) {
				return 'Choose an income category.';
			}
			return null;
		}
		case 'source':
			return form.source ? null : 'Choose an account.';
		case 'to_source':
			if (form.type !== 'transfer_out') return null;
			if (form.to_source && String(form.to_source) === String(form.source)) {
				return 'Choose a different destination account.';
			}
			return null;
		case 'fee': {
			const raw = form.fee === '' || form.fee == null ? '0' : String(form.fee);
			const n = Number(raw);
			if (!Number.isFinite(n) || n < 0) return 'Enter a valid fee.';
			return null;
		}
		case 'date_effective':
			return parseDateShort(form.date_effective) ? null : 'Pick a valid date.';
		default:
			return null;
	}
}

function buildBody(form) {
	const type = form.type;
	const body = {
		type,
		title: form.title.trim() || (type === 'transfer_in' || type === 'transfer_out' ? '' : 'Untitled'),
		merchant: type === 'expense' || type === 'income' ? form.merchant.trim() : '',
		amount: Number(form.amount).toFixed(2),
		note: form.note.trim(),
		source: Number(form.source),
		status: form.status || 'active',
		date_created: todayISO(),
		date_effective: parseDateShort(form.date_effective) || todayISO(),
		is_partial: type === 'expense' ? Boolean(form.is_partial) : false
	};

	if (type === 'expense') {
		const ids = form.categoryIds.map(Number).filter((n) => Number.isFinite(n));
		const primary = ids.includes(Number(form.primaryCategoryId))
			? Number(form.primaryCategoryId)
			: ids[0];
		body.category = primary ?? null;
		body.categories = ids;
	} else if (type === 'income') {
		body.category = form.incomeCategory ? Number(form.incomeCategory) : null;
		body.categories = [];
	} else {
		body.category = null;
		body.categories = [];
	}

	if (type === 'transfer_out') {
		if (form.to_source) {
			body.to_source = Number(form.to_source);
			body.fee = Number(form.fee || 0).toFixed(2);
		} else {
			body.fee = '0.00';
		}
	}

	return body;
}

function sourcePrompt(type) {
	if (type === 'expense') return 'Which account paid?';
	if (type === 'income') return 'Which account received it?';
	if (type === 'transfer_in') return 'Which account received the transfer?';
	return 'Which account sent the transfer?';
}

function promptFor(key, type, mode) {
	switch (key) {
		case 'type':
			return { title: 'What kind of transaction?', hint: 'Pick a type — you can change fields later.' };
		case 'amount':
			return { title: 'How much was it?', hint: 'Use the calculator icon for quick math.' };
		case 'title':
			return {
				title: type === 'expense' ? 'What did you buy?' : 'What is this transaction for?',
				hint: 'Optional — blank titles become “Untitled” (transfers stay untitled).'
			};
		case 'merchant':
			return {
				title: type === 'income' ? 'Where did it come from?' : 'Where did you spend it?',
				hint: 'Optional store or payer.'
			};
		case 'category':
			return type === 'expense'
				? {
						title: 'Which categories?',
						hint: `Pick up to ${MAX_EXPENSE_CATEGORIES} — the starred one is primary.`
					}
				: { title: 'Which category?', hint: 'Choose an income category.' };
		case 'source':
			return {
				title: sourcePrompt(type),
				hint: 'Defaults to your last-used account.'
			};
		case 'to_source':
			return {
				title: 'Where did the money go?',
				hint: 'Optional — pick a destination for a transfer between accounts.'
			};
		case 'fee':
			return { title: 'Any transfer fee?', hint: 'Optional — enter 0 if none.' };
		case 'date_effective':
			return { title: 'When did this happen?', hint: 'Defaults to today.' };
		case 'details':
			return {
				title: 'Anything else?',
				hint: 'Optional — add a note, status, or partial receipt flag.'
			};
		case 'review':
			return {
				title: mode === 'duplicate' ? 'Review your duplicate' : 'Ready to create',
				hint: 'Click any answer above to edit it.'
			};
		default:
			return { title: '', hint: '' };
	}
}

/**
 * Conversational single-field-at-a-time transaction composer.
 *
 * - Enter advances (empty optional fields are skipped); Shift+Enter goes back.
 * - Cmd/Ctrl+Enter submits from any step.
 * - Backspace on an empty input goes back.
 * - Completed answers stack above as clickable summary rows; click one to jump
 *   back and edit it. Passing `mode="duplicate"` opens on the final review step
 *   with every field prefilled.
 */
export function ConversationalTransactionModal({
	open,
	mode = 'create',
	initial = null,
	items = [],
	sources = [],
	expenseCategories = [],
	incomeCategories = [],
	defaultExpenseCategoryId = null,
	defaultIncomeCategoryId = null,
	defaultSourceId = '',
	onClose,
	onSubmit
}) {
	const [initialSession] = useState(() =>
		buildInitialSession({
			initial,
			mode,
			defaultSourceId,
			defaultExpenseCategoryId,
			defaultIncomeCategoryId
		})
	);
	const [form, setForm] = useState(initialSession.form);
	const [stepKey, setStepKey] = useState(initialSession.stepKey);
	const [visited, setVisited] = useState(initialSession.visited);
	const [error, setError] = useState('');
	const [submitting, setSubmitting] = useState(false);
	const activePanelRef = useRef(null);
	const actionsRef = useRef({});

	const steps = useMemo(() => stepsFor(form.type, form.to_source), [form.type, form.to_source]);
	const expenseOptions = useMemo(
		() => expenseCategoryOptions(expenseCategories),
		[expenseCategories]
	);
	const incomeOptions = useMemo(
		() => incomeCategories.map((c) => ({ value: String(c.id), label: c.name })),
		[incomeCategories]
	);
	const activeSourceOptions = useMemo(
		() => sourceSelectOptions(sources).map((s) => ({ value: String(s.id), label: s.name })),
		[sources]
	);
	const sourceOptions = useMemo(() => {
		if (form.source && !activeSourceOptions.some((o) => o.value === String(form.source))) {
			const found = sources.find((s) => String(s.id) === String(form.source));
			return [
				{ value: String(form.source), label: found?.name || `Source #${form.source}` },
				...activeSourceOptions
			];
		}
		return activeSourceOptions;
	}, [activeSourceOptions, form.source, sources]);
	const destinationOptions = useMemo(
		() => activeSourceOptions.filter((o) => o.value !== String(form.source)),
		[activeSourceOptions, form.source]
	);
	const expenseCategoryMap = useMemo(() => {
		const map = new Map();
		expenseCategories.forEach((c) => map.set(c.id, c));
		return map;
	}, [expenseCategories]);
	const incomeCategoryMap = useMemo(() => {
		const map = new Map();
		incomeCategories.forEach((c) => map.set(c.id, c));
		return map;
	}, [incomeCategories]);

	useEffect(() => {
		if (!open) return;
		const panel = activePanelRef.current;
		if (!panel) return;
		const target =
			panel.querySelector('input[type="radio"]:checked') ||
			panel.querySelector(
				'input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), button[aria-haspopup="listbox"]:not([disabled])'
			) ||
			panel;
		target.focus?.({ preventScroll: true });
		panel.scrollIntoView?.({ block: 'nearest' });
	}, [open, stepKey]);

	const update = (key, value) => {
		setForm((prev) => ({ ...prev, [key]: value }));
		setError('');
	};

	const onTypeChange = (nextType) => {
		setForm((prev) => {
			if (prev.type === nextType) return prev;
			const next = { ...prev, type: nextType };
			if (nextType !== 'transfer_out') {
				next.to_source = '';
				next.fee = '0.00';
			}
			if (nextType !== 'expense') next.is_partial = false;
			if (
				nextType === 'expense' &&
				!next.categoryIds.length &&
				defaultExpenseCategoryId != null
			) {
				next.categoryIds = [Number(defaultExpenseCategoryId)];
				next.primaryCategoryId = Number(defaultExpenseCategoryId);
			}
			if (nextType === 'income' && !next.incomeCategory && defaultIncomeCategoryId != null) {
				next.incomeCategory = String(defaultIncomeCategoryId);
			}
			return next;
		});
		setVisited((prev) => {
			const nextSteps = stepsFor(nextType, nextType === 'transfer_out' ? form.to_source : '');
			const next = new Set();
			for (const key of prev) {
				if (key === 'category') continue;
				if (nextSteps.includes(key)) next.add(key);
			}
			return next;
		});
		setError('');
	};

	const goBack = () => {
		if (submitting) return;
		setError('');
		const idx = steps.indexOf(stepKey);
		if (idx > 0) setStepKey(steps[idx - 1]);
	};

	const jumpTo = (key) => {
		if (submitting) return;
		if (!steps.includes(key)) return;
		setError('');
		setStepKey(key);
	};

	const submit = async () => {
		if (submitting) return;
		for (const key of steps) {
			if (key === 'review') continue;
			const err = validateStep(key, form);
			if (err) {
				const failIdx = steps.indexOf(key);
				setVisited((prev) => {
					const next = new Set(prev);
					for (let i = 0; i < failIdx; i += 1) next.add(steps[i]);
					return next;
				});
				setStepKey(failIdx >= 0 ? key : 'type');
				setError(err);
				return;
			}
		}
		setError('');
		setSubmitting(true);
		try {
			await onSubmit?.({ body: buildBody(form), items });
			onClose?.();
		} catch (err) {
			setError(err?.message || 'Could not save transaction.');
		} finally {
			setSubmitting(false);
		}
	};

	const goNext = () => {
		if (submitting) return;
		if (stepKey === 'review') {
			submit();
			return;
		}
		const err = validateStep(stepKey, form);
		if (err) {
			setError(err);
			return;
		}
		setError('');
		setVisited((prev) => new Set(prev).add(stepKey));
		const idx = steps.indexOf(stepKey);
		if (idx < 0 || idx >= steps.length - 1) {
			submit();
			return;
		}
		setStepKey(steps[idx + 1]);
	};

	useEffect(() => {
		actionsRef.current = { goNext, goBack, submit };
	});

	useEffect(() => {
		if (!open) return undefined;
		const onKey = (e) => {
			if (e.defaultPrevented || e.isComposing) return;
			const target = e.target;
			if (
				target instanceof Element &&
				target.closest('[role="listbox"], [role="option"]')
			) {
				return;
			}
			const activePanel = activePanelRef.current;
			const inActivePanel =
				activePanel && target instanceof Node && activePanel.contains(target);
			if (e.key === 'Enter') {
				// Summary rows and footer nav buttons activate natively.
				if (
					!inActivePanel &&
					target instanceof Element &&
					target.closest('button')
				) {
					return;
				}
				if (e.metaKey || e.ctrlKey) {
					e.preventDefault();
					actionsRef.current.submit();
					return;
				}
				if (e.shiftKey) {
					e.preventDefault();
					actionsRef.current.goBack();
					return;
				}
				if (target instanceof Element && target.tagName === 'TEXTAREA') return;
				e.preventDefault();
				actionsRef.current.goNext();
				return;
			}
			if (e.key === 'Backspace' && !e.metaKey && !e.ctrlKey && !e.altKey) {
				const tag = target instanceof Element ? target.tagName : '';
				const editable = tag === 'INPUT' || tag === 'TEXTAREA';
				if (editable && !target.disabled && !target.readOnly && target.value === '') {
					e.preventDefault();
					actionsRef.current.goBack();
				}
			}
		};
		document.addEventListener('keydown', onKey);
		return () => document.removeEventListener('keydown', onKey);
	}, [open]);

	const summaryText = (key) => {
		switch (key) {
			case 'type':
				return TYPE_OPTIONS.find((o) => o.value === form.type)?.label || form.type;
			case 'amount':
				return form.amount !== '' ? formatCostFull(form.amount) : '—';
			case 'title':
				return form.title.trim() || 'Untitled';
			case 'merchant':
				return form.merchant.trim() || '—';
			case 'category':
				if (form.type === 'expense') {
					return formatCategoryTags(
						form.categoryIds,
						expenseCategoryMap,
						form.primaryCategoryId
					);
				}
				if (form.type === 'income') {
					return incomeCategoryMap.get(Number(form.incomeCategory))?.name || '—';
				}
				return '—';
			case 'source': {
				const src = sources.find((s) => String(s.id) === String(form.source));
				return src?.name || '—';
			}
			case 'to_source': {
				const src = sources.find((s) => String(s.id) === String(form.to_source));
				return src?.name || 'External / no destination';
			}
			case 'fee':
				return formatCostFull(form.fee === '' ? 0 : form.fee);
			case 'date_effective':
				return formatDateLong(parseDateShort(form.date_effective)) || '—';
			case 'details': {
				const bits = [];
				if (form.status === 'archived') bits.push('Archived');
				if (form.type === 'expense' && form.is_partial) bits.push('Partial receipt');
				if (form.note.trim()) bits.push(`Note: ${form.note.trim()}`);
				return bits.length ? bits.join(' · ') : 'No extra details';
			}
			default:
				return '';
		}
	};

	const renderActiveControl = () => {
		switch (stepKey) {
			case 'type':
				return (
					<div
						role="radiogroup"
						aria-label="Transaction type"
						className="grid grid-cols-1 gap-2 sm:grid-cols-2"
					>
						{TYPE_OPTIONS.map((opt) => {
							const checked = form.type === opt.value;
							return (
								<label
									key={opt.value}
									className={cn(
										'flex cursor-pointer items-center gap-2.5 rounded-md border px-3 py-2.5 transition-colors',
										checked
											? 'border-primary bg-primary/10 text-fg'
											: 'border-line bg-surface-2/40 text-muted hover:border-primary/40 hover:text-fg'
									)}
								>
									<input
										type="radio"
										name="conversational-txn-type"
										value={opt.value}
										checked={checked}
										onChange={() => onTypeChange(opt.value)}
										className="accent-primary h-4 w-4 shrink-0 cursor-pointer"
									/>
									<TypeGlyph type={opt.value} size={15} className="h-7 w-7" />
									<span className="min-w-0">
										<span className="block text-sm font-medium">{opt.label}</span>
										<span className="text-muted block truncate text-xs">
											{opt.description}
										</span>
									</span>
								</label>
							);
						})}
					</div>
				);
			case 'amount':
				return (
					<MoneyField
						id="conversational-txn-amount"
						value={form.amount}
						onChange={(e) => update('amount', e.target.value)}
						placeholder="0.00"
						step="0.01"
						min="0"
						inputMode="decimal"
						aria-label="Amount"
						autoComplete="off"
					/>
				);
			case 'title':
				return (
					<div className="flex items-end gap-2">
						<div className="min-w-0 flex-1">
							<TransactionSuggestionInput
								id="conversational-txn-title"
								field="title"
								value={form.title}
								onChange={(next) => update('title', next)}
								placeholder="Untitled"
								aria-label="Title"
							/>
						</div>
						{form.type === 'expense' ? (
							<PurchaseTitleActions
								query={form.title}
								actionsInTooltip
								buttonClassName="h-10 w-10"
								iconSize={16}
							/>
						) : null}
					</div>
				);
			case 'merchant':
				return (
					<TransactionSuggestionInput
						id="conversational-txn-merchant"
						field="merchant"
						value={form.merchant}
						onChange={(next) => update('merchant', next)}
						placeholder={form.type === 'income' ? 'Who paid you?' : 'Store or merchant'}
						aria-label={form.type === 'income' ? 'Store or payer' : 'Store'}
					/>
				);
			case 'category':
				if (form.type === 'expense') {
					return (
						<CategoryMultiSelect
							options={expenseOptions}
							value={form.categoryIds}
							primaryId={form.primaryCategoryId}
							showCount
							onChange={({ ids, primaryId }) => {
								setForm((prev) => ({
									...prev,
									categoryIds: ids,
									primaryCategoryId: primaryId
								}));
								setError('');
							}}
						/>
					);
				}
				return (
					<Select
						aria-label="Income category"
						value={form.incomeCategory}
						placeholder="Select category"
						onChange={(e) => update('incomeCategory', e.target.value)}
					>
						{incomeOptions.map((opt) => (
							<option key={opt.value} value={opt.value}>
								{opt.label}
							</option>
						))}
					</Select>
				);
			case 'source':
				return (
					<Select
						aria-label="Source account"
						value={form.source}
						placeholder="Select account"
						onChange={(e) => update('source', e.target.value)}
					>
						{sourceOptions.map((opt) => (
							<option key={opt.value} value={opt.value}>
								{opt.label}
							</option>
						))}
					</Select>
				);
			case 'to_source':
				return (
					<Select
						aria-label="Destination account"
						value={form.to_source}
						placeholder="No destination (external)"
						onChange={(e) => update('to_source', e.target.value)}
					>
						<option value="">No destination (external)</option>
						{destinationOptions.map((opt) => (
							<option key={opt.value} value={opt.value}>
								{opt.label}
							</option>
						))}
					</Select>
				);
			case 'fee':
				return (
					<MoneyField
						id="conversational-txn-fee"
						value={form.fee}
						onChange={(e) => update('fee', e.target.value)}
						placeholder="0.00"
						step="0.01"
						min="0"
						inputMode="decimal"
						aria-label="Transfer fee"
						autoComplete="off"
					/>
				);
			case 'date_effective':
				return (
					<Input
						id="conversational-txn-date"
						type="date"
						value={form.date_effective}
						onChange={(e) => update('date_effective', e.target.value)}
						aria-label="Effective date"
					/>
				);
			case 'details':
				return (
					<div className="space-y-3">
						<Input
							id="conversational-txn-note"
							value={form.note}
							onChange={(e) => update('note', e.target.value)}
							placeholder="Optional note"
							aria-label="Note"
							autoComplete="off"
						/>
						<Select
							aria-label="Status"
							value={form.status}
							onChange={(e) => update('status', e.target.value)}
						>
							{STATUS_OPTIONS.map((opt) => (
								<option key={opt.value} value={opt.value}>
									{opt.label}
								</option>
							))}
						</Select>
						{form.type === 'expense' ? (
							<label className="text-muted inline-flex cursor-pointer items-center gap-2 text-sm">
								<input
									type="checkbox"
									className="border-line text-primary focus-visible:ring-primary/40 h-3.5 w-3.5 rounded-sm"
									checked={Boolean(form.is_partial)}
									onChange={(e) => update('is_partial', e.target.checked)}
								/>
								<span className="text-fg" title="Logged items are not the full receipt total">
									Partial receipt
								</span>
							</label>
						) : null}
					</div>
				);
			case 'review':
				return (
					<p className="text-muted text-xs leading-relaxed">
						{items.length > 0
							? `Copies ${items.length} line item${items.length === 1 ? '' : 's'} from the original. `
							: ''}
						Press <kbd className={KBD_CLASS}>⌘/Ctrl + Enter</kbd> to{' '}
						{mode === 'duplicate' ? 'duplicate' : 'create'}, or click any answer above to edit it.
					</p>
				);
			default:
				return null;
		}
	};

	const prompt = promptFor(stepKey, form.type, mode);
	const stepIndex = steps.indexOf(stepKey);
	const canBack = stepIndex > 0;
	const isReview = stepKey === 'review';

	const footer = (
		<>
			{canBack ? (
				<Button variant="secondary" onClick={goBack} disabled={submitting}>
					Back
				</Button>
			) : null}
			{isReview ? (
				<Button onClick={submit} loading={submitting}>
					<Check size={16} /> {mode === 'duplicate' ? 'Create duplicate' : 'Create transaction'}
				</Button>
			) : (
				<Button onClick={goNext} disabled={submitting}>
					Next <ChevronRight size={16} />
				</Button>
			)}
		</>
	);

	return (
		<Modal
			open={open}
			onClose={() => {
				if (!submitting) onClose?.();
			}}
			title={mode === 'duplicate' ? 'Duplicate transaction' : 'New transaction'}
			size="md"
			footer={footer}
		>
			<div data-txn-composer className="space-y-2 overflow-visible">
				{steps.map((key) => {
					if (key === stepKey) {
						return (
							<div
								key={key}
								ref={activePanelRef}
								tabIndex={-1}
								className="border-primary/40 bg-primary/[0.04] relative z-20 space-y-3 overflow-visible rounded-lg border p-3 outline-none sm:p-4"
							>
								<div className="flex items-baseline justify-between gap-2">
									<div className="min-w-0">
										<p className="text-fg text-sm font-semibold sm:text-base">
											{prompt.title}
										</p>
										{prompt.hint ? (
											<p className="text-muted mt-0.5 text-xs">{prompt.hint}</p>
										) : null}
									</div>
									{steps.length > 1 ? (
										<span className="text-muted shrink-0 text-[10px] font-medium tabular-nums">
											{Math.max(stepIndex, 0) + 1}/{steps.length}
										</span>
									) : null}
								</div>
								{renderActiveControl()}
								{error ? (
									<p
										role="alert"
										className="bg-danger/10 text-danger rounded-md px-3 py-2 text-xs"
									>
										{error}
									</p>
								) : null}
							</div>
						);
					}
					if (!visited.has(key) || key === 'review') return null;
					return (
						<button
							key={key}
							type="button"
							onClick={() => jumpTo(key)}
							disabled={submitting}
							className="group border-line bg-surface-2/40 hover:border-primary/40 flex w-full cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-left transition-colors"
						>
							<span className="text-muted w-20 shrink-0 text-[10px] font-semibold tracking-wide uppercase sm:w-24">
								{STEP_LABELS[key] || key}
							</span>
							<span className="text-fg min-w-0 flex-1 truncate text-sm">
								{summaryText(key)}
							</span>
							<Pencil
								size={12}
								className="text-muted shrink-0 opacity-60 transition-opacity group-hover:opacity-100"
								aria-hidden
							/>
						</button>
					);
				})}
				<div className="text-muted flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-[11px]">
					<span className="inline-flex items-center gap-1">
						<kbd className={KBD_CLASS}>Enter</kbd> next
					</span>
					<span className="inline-flex items-center gap-1">
						<kbd className={KBD_CLASS}>Shift + Enter</kbd> back
					</span>
					<span className="inline-flex items-center gap-1">
						<kbd className={KBD_CLASS}>⌘/Ctrl + Enter</kbd> create
					</span>
				</div>
			</div>
		</Modal>
	);
}

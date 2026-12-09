import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { Ban, RefreshCw } from 'lucide-react';

import { cn, formatCost } from '../../lib/format';
import { usePurchaseActions, usePurchaseLookup } from '../../lib/purchases';
import { toast } from '../../stores/toastStore';
import { useIsProfileOwner } from '../../stores/profileStore';
import { Button, Spinner } from '../ui';

function statusLabel(status) {
	if (status === 'regular') return 'Regular';
	if (status === 'lapsed') return 'Lapsed';
	if (status === 'related') return 'Related';
	return 'Seen before';
}

function formatMoney(value) {
	if (value == null || value === '') return '—';
	return formatCost(value);
}

function purchaseSummary(primary) {
	return [
		`Last ${formatMoney(primary.typical_price)}`,
		`qty ${primary.typical_qty ?? '—'}`,
		primary.last_merchant || 'Unknown',
		primary.days_since_last != null ? `${primary.days_since_last}d ago` : primary.last_purchased_at
	]
		.filter(Boolean)
		.join(' · ');
}

function PurchaseHintInfo({ primary, matches = [], onInteractStart }) {
	const extraCount = matches.length > 1 ? matches.length - 1 : 0;
	const summary = purchaseSummary(primary);

	return (
		<div className="w-full min-w-0 text-xs">
			<div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
				<span className="text-fg font-semibold">{primary.display_title}</span>
				<span className="text-muted">{statusLabel(primary.status)}</span>
				{primary.match_kind === 'related' && (
					<span className="text-muted">· related size/pack</span>
				)}
			</div>
			<p className="text-muted mt-1 leading-relaxed">{summary}</p>
			<p className="text-muted mt-0.5 leading-relaxed">
				Avg {formatMoney(primary.avg_price)} · {primary.purchase_count} buys
				{primary.usual_interval_days != null
					? ` · ~${Math.round(primary.usual_interval_days)}d apart`
					: ''}
			</p>
			{primary.recent?.length > 0 && (
				<ul className="text-muted border-line/60 mt-1.5 space-y-0.5 border-t pt-1.5">
					{primary.recent.map((r, i) => (
						<li key={`${r.transaction_id}-${i}`}>
							{r.date_effective}: {formatMoney(r.cost)} × {r.quantity} {r.unit} @ {r.merchant}
							{r.transaction_id ? (
								<>
									{' '}
									<Link
										to={`/transactions/${r.transaction_id}`}
										className="text-primary pointer-events-auto hover:underline"
										onMouseDown={onInteractStart}
									>
										view
									</Link>
								</>
							) : null}
						</li>
					))}
				</ul>
			)}
			{primary.related?.length > 0 && (
				<p className="text-muted mt-1.5">
					Related: {primary.related.map((r) => r.display_title).join(', ')}
				</p>
			)}
			{extraCount > 0 && (
				<p className="text-muted mt-1.5">
					+{extraCount} other match{extraCount > 1 ? 'es' : ''}
				</p>
			)}
		</div>
	);
}

/**
 * Purchase-history icons for a typed title.
 *
 * Owner-only: exclude / mark-regular icons whose hover reveals the purchase
 * info tooltip (desktop). Non-owners see nothing.
 *
 * `actionsInTooltip`: icons only open the tooltip, and the exclude /
 * mark-regular actions live inside it as text buttons. Used on touch screens
 * where there is no hover.
 *
 * `preventFocusLoss`: keep the parent cell's input focused while the icons are
 * used, so DataSheet inline editing does not cancel on blur.
 */
export function ScanPurchaseActions({
	query,
	buttonClassName = 'h-8 w-8',
	iconSize = 15,
	actionsInTooltip = false,
	preventFocusLoss = false,
	className = ''
}) {
	const { data } = usePurchaseLookup(query);
	const { markRegular, exclude } = usePurchaseActions();
	const isOwner = useIsProfileOwner();
	const matches = data?.matches || [];
	const primary = matches[0];
	const wrapRef = useRef(null);
	const tipRef = useRef(null);
	const [tipOpen, setTipOpen] = useState(false);
	const [pos, setPos] = useState(null);
	const hideTimer = useRef(null);

	useEffect(() => {
		markRegular.reset();
		exclude.reset();
	}, [query]); // eslint-disable-line react-hooks/exhaustive-deps -- reset action state when the row title changes

	useLayoutEffect(() => {
		if (!tipOpen || !wrapRef.current) {
			setPos(null);
			return undefined;
		}
		const place = () => {
			const rect = wrapRef.current.getBoundingClientRect();
			const width = Math.min(300, window.innerWidth - 16);
			const pad = 8;
			let left = rect.right - width;
			if (left < pad) left = pad;
			const tipH = tipRef.current?.offsetHeight || 160;
			const spaceBelow = window.innerHeight - rect.bottom - pad;
			const spaceAbove = rect.top - pad;
			const flipUp = spaceBelow < tipH && spaceAbove > spaceBelow;
			let top = flipUp ? rect.top - tipH - 4 : rect.bottom + 4;
			if (top < pad) top = pad;
			setPos({ top, left, width });
		};
		place();
		const raf = requestAnimationFrame(place);
		window.addEventListener('resize', place);
		window.addEventListener('scroll', place, true);
		return () => {
			cancelAnimationFrame(raf);
			window.removeEventListener('resize', place);
			window.removeEventListener('scroll', place, true);
		};
	}, [tipOpen, primary]);

	useEffect(() => {
		if (!tipOpen) return undefined;
		const onPointerDown = (event) => {
			if (wrapRef.current?.contains(event.target)) return;
			if (tipRef.current?.contains(event.target)) return;
			setTipOpen(false);
		};
		document.addEventListener('pointerdown', onPointerDown);
		return () => document.removeEventListener('pointerdown', onPointerDown);
	}, [tipOpen]);

	const clearHide = () => {
		if (hideTimer.current) {
			clearTimeout(hideTimer.current);
			hideTimer.current = null;
		}
	};

	const scheduleHide = () => {
		// Touch mode closes via the pointer-down listener instead of mouseleave.
		if (actionsInTooltip) return;
		clearHide();
		hideTimer.current = setTimeout(() => setTipOpen(false), 120);
	};

	if (exclude.isSuccess || !primary) return null;
	if (!isOwner) return null;

	const actionsBusy = exclude.isPending || markRegular.isPending;
	const showMarkRegular = isOwner && primary.status !== 'regular' && !markRegular.isSuccess;

	const handleExclude = (matchedTitle) => {
		exclude.mutate(
			{ queryTitle: query, matchedTitle },
			{
				onSuccess: () => toast.info('Won’t match those titles again.'),
				onError: () => toast.error('Could not save exclusion.')
			}
		);
	};

	const handleMarkRegular = (title) => {
		markRegular.mutate(title, {
			onSuccess: () => {
				setTipOpen(false);
				toast.success('Marked as regular buy.');
			},
			onError: () => toast.error('Could not mark as regular.')
		});
	};

	const keepFocus = (event) => {
		if (preventFocusLoss) event.preventDefault();
	};

	const actionButtons = (buttonClass, openOnly = false) => (
		<>
			<Button
				variant="ghost"
				size="icon"
				type="button"
				className={cn('text-muted hover:text-danger', buttonClass)}
				aria-label="Not the same product"
				title="Not the same product"
				disabled={!openOnly && actionsBusy}
				aria-busy={exclude.isPending || undefined}
				onClick={(event) => {
					event.stopPropagation();
					if (openOnly) {
						setTipOpen(true);
						return;
					}
					handleExclude(primary.display_title);
				}}
			>
				{exclude.isPending ? <Spinner size={iconSize} alt="" /> : <Ban size={iconSize} />}
			</Button>
			{showMarkRegular && (
				<Button
					variant="ghost"
					size="icon"
					type="button"
					className={cn('text-muted hover:text-primary', buttonClass)}
					aria-label="Mark as regular"
					title="Mark as regular"
					disabled={!openOnly && actionsBusy}
					aria-busy={markRegular.isPending || undefined}
					onClick={(event) => {
						event.stopPropagation();
						if (openOnly) {
							setTipOpen(true);
							return;
						}
						handleMarkRegular(primary.display_title);
					}}
				>
					{markRegular.isPending ? (
						<Spinner size={iconSize} alt="" />
					) : (
						<RefreshCw size={iconSize} />
					)}
				</Button>
			)}
		</>
	);

	const inlineActions = isOwner ? actionButtons(buttonClassName, actionsInTooltip) : null;
	const tooltipActions =
		isOwner && actionsInTooltip ? (
			<div className="mt-2 flex flex-wrap gap-1.5">
				<Button
					variant="secondary"
					size="sm"
					type="button"
					className="h-7 text-xs"
					onClick={() => handleExclude(primary.display_title)}
					loading={exclude.isPending}
					disabled={actionsBusy}
				>
					Not the same product
				</Button>
				{showMarkRegular && (
					<Button
						variant="secondary"
						size="sm"
						type="button"
						className="h-7 text-xs"
						onClick={() => handleMarkRegular(primary.display_title)}
						loading={markRegular.isPending}
						disabled={actionsBusy}
					>
						Mark as regular
					</Button>
				)}
			</div>
		) : null;

	return (
		<>
			<span
				ref={wrapRef}
				className={cn('inline-flex items-center gap-0.5', className)}
				onMouseDown={keepFocus}
				onMouseEnter={() => {
					if (actionsInTooltip) return;
					clearHide();
					setTipOpen(true);
				}}
				onMouseLeave={scheduleHide}
			>
				{inlineActions}
			</span>
			{tipOpen &&
				pos &&
				createPortal(
					<div
						ref={tipRef}
						className="border-line bg-surface pointer-events-auto fixed z-[81] rounded-md border px-2.5 py-2 shadow-lg"
						style={{ top: pos.top, left: pos.left, width: pos.width }}
						role="tooltip"
						onMouseDown={keepFocus}
						onMouseEnter={clearHide}
						onMouseLeave={scheduleHide}
					>
						<PurchaseHintInfo primary={primary} matches={matches} />
						{tooltipActions}
					</div>,
					document.body
				)}
		</>
	);
}

/**
 * Compact purchase-history affordance for title cells.
 * Owner-only; hover (desktop) or tap (mobile) reveals the info tooltip.
 */
export function PurchaseTitleActions({
	actionsInTooltip = false,
	buttonClassName = 'h-8 w-8',
	...props
}) {
	return (
		<ScanPurchaseActions
			{...props}
			actionsInTooltip={actionsInTooltip}
			buttonClassName={buttonClassName}
		/>
	);
}

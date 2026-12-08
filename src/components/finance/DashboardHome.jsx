import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
	Bar,
	BarChart,
	CartesianGrid,
	Cell,
	Pie,
	PieChart,
	ResponsiveContainer,
	Tooltip,
	XAxis,
	YAxis
} from 'recharts';
import { ArrowDownLeft, ArrowUpRight, LayoutDashboard, ScanLine } from 'lucide-react';

import { cn, formatActivityDate, formatCost, hasUpcomingBalance } from '../../lib/format';
import { PageHeader } from '../layout/PageHeader';
import { Button, EmptyState, LoadingSwap } from '../ui';
import { CostAmount } from './CostAmount';
import { ProfileSwitcher } from './ProfileSwitcher';
import { LedgerAmount, TypeGlyph } from './txnDisplay';

const PERIODS = [
	{ value: '7', label: '7', title: 'Past 7 days' },
	{ value: '28', label: '28', title: 'Past 28 days' },
	{ value: '60', label: '60', title: 'Past 60 days' },
	{ value: '120', label: '120', title: 'Past 120 days' }
];

const CATEGORY_COLORS = [
	'var(--primary)',
	'var(--accent)',
	'#c4a35a',
	'#8a8f98',
	'#a67c52',
	'#d17c83'
];

function PeriodToggle({ period, onPeriod }) {
	return (
		<div className="border-line bg-surface-2 inline-flex rounded-md border p-0.5">
			{PERIODS.map((g) => (
				<Button
					key={g.value}
					type="button"
					size="sm"
					variant={period === g.value ? 'primary' : 'ghost'}
					className="h-8"
					title={g.title}
					aria-label={g.title}
					onClick={() => onPeriod(g.value)}
				>
					{g.label}
				</Button>
			))}
		</div>
	);
}

function tooltipStyle() {
	return {
		background: 'var(--surface)',
		border: '1px solid var(--line)',
		borderRadius: 8,
		color: 'var(--fg)',
		fontSize: 12
	};
}

function formatNet(value) {
	const amount = Number(value);
	if (!Number.isFinite(amount)) return '—';
	const formatted = formatCost(Math.abs(amount));
	if (formatted === '—') return formatted;
	if (amount > 0) return `+${formatted}`;
	if (amount < 0) return `−${formatted}`;
	return formatted;
}

function netToneClass(value) {
	const amount = Number(value);
	if (amount > 0) return 'text-success';
	if (amount < 0) return 'text-danger';
	return 'text-fg';
}

function CashFlowChart({ points, loading }) {
	return (
		<div className="relative h-full min-h-0 w-full overflow-hidden">
			<div className="absolute inset-0">
				<LoadingSwap loading={loading} compact label="" className="h-full min-h-0">
					{!points.length ? (
						<p className="text-muted flex h-full min-h-0 items-center justify-center text-sm">
							No cash flow in this range.
						</p>
					) : (
						<div className="h-full min-h-0 w-full">
							<ResponsiveContainer width="100%" height="100%">
								<BarChart
									data={points}
									margin={{ top: 8, right: 4, left: 0, bottom: 0 }}
									barCategoryGap="12%"
								>
									<CartesianGrid stroke="var(--line)" strokeDasharray="3 6" vertical={false} />
									<XAxis
										dataKey="label"
										tick={{ fill: 'var(--muted)', fontSize: 10 }}
										axisLine={false}
										tickLine={false}
										interval={points.length <= 8 ? 0 : Math.ceil(points.length / 7) - 1}
										minTickGap={8}
									/>
									<YAxis hide />
									<Tooltip
										cursor={{ fill: 'var(--surface-2)', fillOpacity: 0.6 }}
										contentStyle={tooltipStyle()}
										formatter={(value, name) => [formatCost(value), name]}
									/>
									<Bar
										dataKey="moneyIn"
										name="Money in"
										stackId="flow"
										fill="var(--success)"
										maxBarSize={28}
									/>
									<Bar
										dataKey="moneyOut"
										name="Money out"
										stackId="flow"
										fill="var(--danger)"
										maxBarSize={28}
									/>
								</BarChart>
							</ResponsiveContainer>
						</div>
					)}
				</LoadingSwap>
			</div>
		</div>
	);
}

function CategoryPie({ rows }) {
	if (!rows.length) {
		return (
			<p className="text-muted flex h-full min-h-0 items-center justify-center text-sm">
				No category spend in this period.
			</p>
		);
	}

	const data = rows.map((row, index) => ({
		...row,
		color: CATEGORY_COLORS[index % CATEGORY_COLORS.length]
	}));

	return (
		<div className="flex h-full min-h-0 items-center gap-3 overflow-hidden">
			<div className="relative h-full min-h-0 min-w-[7.5rem] flex-1 overflow-hidden">
				<div className="absolute inset-0">
					<ResponsiveContainer width="100%" height="100%">
						<PieChart>
							<Pie
								data={data}
								dataKey="amount"
								nameKey="name"
								innerRadius="58%"
								outerRadius="88%"
								paddingAngle={2}
								stroke="var(--surface)"
								strokeWidth={1}
							>
								{data.map((row) => (
									<Cell key={row.id ?? `slice-${row.name}`} fill={row.color} />
								))}
							</Pie>
							<Tooltip
								contentStyle={tooltipStyle()}
								formatter={(value, name) => [formatCost(value), name]}
							/>
						</PieChart>
					</ResponsiveContainer>
				</div>
			</div>
			<ul className="flex min-h-0 w-[52%] shrink-0 flex-col justify-center gap-1.5 overflow-auto">
				{data.map((row) => (
					<li
						key={row.id ?? `legend-${row.name}`}
						className="flex items-baseline justify-between gap-2"
					>
						<p className="text-fg flex min-w-0 items-center gap-1.5 text-sm font-medium">
							<span className="h-2 w-2 shrink-0 rounded-full" style={{ background: row.color }} />
							<span className="truncate">{row.name}</span>
						</p>
						<p className="text-fg shrink-0 text-xs font-semibold tabular-nums">
							{row.percent}% · <CostAmount value={row.amount} />
						</p>
					</li>
				))}
			</ul>
		</div>
	);
}

function DashboardPane({
	balance,
	moneyIn,
	moneyOut,
	chips,
	selectedChip,
	onChip,
	recent,
	recentLoading
}) {
	const showProjected = hasUpcomingBalance(balance);

	return (
		<div className="flex h-full min-h-0 flex-col gap-3 overflow-hidden">
			<section className="border-line bg-surface shrink-0 rounded-lg border px-4 py-4">
				<p className="text-muted text-sm font-medium">Your balance</p>
				<p className="text-fg mt-1 text-[2rem] leading-none font-semibold tracking-tight tabular-nums">
					{balance ? <CostAmount value={balance.balance} className="text-fg font-semibold" /> : '—'}
				</p>
				{showProjected && (
					<p
						className={cn(
							'mt-1.5 text-sm font-semibold tabular-nums',
							netToneClass(Number(balance.projected_balance) - Number(balance.balance || 0))
						)}
					>
						Projected{' '}
						<CostAmount
							value={balance.projected_balance}
							className={cn(
								'font-semibold',
								netToneClass(Number(balance.projected_balance) - Number(balance.balance || 0))
							)}
						/>
					</p>
				)}
				{balance?.sources?.length > 0 && (
					<ul className="border-line mt-3 flex flex-row flex-wrap items-baseline gap-x-4 gap-y-1.5 border-t pt-3">
						{balance.sources.slice(0, 3).map((src) => (
							<li key={src.id} className="flex min-w-0 items-baseline gap-2 text-sm">
								<span
									className={`truncate ${src.status === 'archived' ? 'text-muted' : 'text-fg'}`}
								>
									{src.name}
									{src.status === 'archived' ? ' · archived' : ''}
								</span>
								<CostAmount value={src.balance} className="text-fg shrink-0" />
							</li>
						))}
					</ul>
				)}
			</section>

			<div className="grid shrink-0 grid-cols-2 gap-3">
				<div className="border-line bg-surface rounded-lg border px-4 py-3">
					<p className="text-success flex items-center gap-1 text-xs font-semibold tracking-wide uppercase">
						<ArrowDownLeft size={14} /> Money in
					</p>
					<p className="text-success mt-1 text-lg font-semibold tabular-nums">
						<CostAmount value={moneyIn} prefix="+" className="text-success font-semibold" />
					</p>
				</div>
				<div className="border-line bg-surface rounded-lg border px-4 py-3">
					<p className="text-danger flex items-center gap-1 text-xs font-semibold tracking-wide uppercase">
						<ArrowUpRight size={14} /> Money out
					</p>
					<p className="text-danger mt-1 text-lg font-semibold tabular-nums">
						<CostAmount value={moneyOut} prefix="−" className="text-danger font-semibold" />
					</p>
				</div>
			</div>

			{chips.length > 0 && (
				<div className="flex shrink-0 flex-wrap gap-2">
					<button
						type="button"
						onClick={() => onChip(null)}
						className={cn(
							'cursor-pointer rounded-full border px-3 py-1.5 text-sm font-medium whitespace-nowrap transition-colors',
							selectedChip == null
								? 'border-primary bg-primary/12 text-primary'
								: 'border-line text-muted hover:text-fg'
						)}
					>
						All
					</button>
					{chips.map((chip) => (
						<button
							key={chip.id}
							type="button"
							onClick={() => onChip(chip.id)}
							className={cn(
								'cursor-pointer rounded-full border px-3 py-1.5 text-sm font-medium whitespace-nowrap transition-colors',
								selectedChip === chip.id
									? 'border-primary bg-primary/12 text-primary'
									: 'border-line text-muted hover:text-fg'
							)}
						>
							{chip.name}
						</button>
					))}
				</div>
			)}

			<section className="flex min-h-0 flex-1 flex-col">
				<div className="mb-1 flex shrink-0 items-baseline justify-between gap-3">
					<h2 className="text-muted text-[11px] font-semibold tracking-[0.14em] uppercase">
						Latest transactions
					</h2>
					<Link to="/transactions" className="text-primary text-sm font-medium hover:underline">
						See all
					</Link>
				</div>
				<LoadingSwap loading={recentLoading} compact label="">
					{recent.length === 0 ? (
						<p className="text-muted py-6 text-center text-sm">
							{selectedChip == null
								? 'No past or current transactions yet.'
								: 'No past or current transactions in this category.'}
						</p>
					) : (
						<ul className="divide-line min-h-0 flex-1 divide-y overflow-hidden">
							{recent.map((row) => (
								<li key={row.id}>
									<Link
										to={`/transactions/${row.id}`}
										className="flex cursor-pointer items-center gap-3 py-2.5"
									>
										<TypeGlyph
											type={
												row.type === 'transfer_out' && row.to_source != null ? 'transfer' : row.type
											}
										/>
										<div className="min-w-0 flex-1">
											<p className="text-fg truncate text-[15px] leading-tight font-medium">
												{row.title || 'Untitled'}
											</p>
											<p className="text-muted truncate text-xs leading-tight">
												{row.merchant || 'Unknown'}
												{row.date_effective ? ` · ${formatActivityDate(row.date_effective)}` : ''}
											</p>
										</div>
										<LedgerAmount
											amount={row.amount}
											type={row.type}
											row={row}
											className="shrink-0 text-[15px]"
										/>
									</Link>
								</li>
							))}
						</ul>
					)}
				</LoadingSwap>
			</section>
		</div>
	);
}

function AnalyticsPane({
	period,
	onPeriod,
	net,
	chartPoints,
	chartLoading,
	barRows,
	breakdownLoading,
	breakdownError
}) {
	return (
		<div className="flex h-full min-h-0 flex-col gap-3 overflow-hidden">
			{breakdownError ? (
				<EmptyState
					icon={LayoutDashboard}
					title="Could not load analytics"
					description="Something went wrong while fetching spend data."
				/>
			) : (
				<LoadingSwap loading={breakdownLoading} compact className="flex min-h-0 flex-col">
					<div className="grid h-full min-h-0 grid-rows-2 gap-3">
						<div className="border-line bg-surface flex min-h-0 flex-col overflow-hidden rounded-lg border p-4">
							<div className="flex shrink-0 items-start justify-between gap-3">
								<div>
									<p className="text-muted text-xs font-medium tracking-wide uppercase">Net</p>
									<p className={cn('text-xl font-semibold tabular-nums', netToneClass(net))}>
										{formatNet(net)}
									</p>
								</div>
								<div className="text-muted flex flex-col gap-3 pt-1 text-[11px] font-medium">
									<PeriodToggle period={period} onPeriod={onPeriod} />
								</div>
							</div>
							<div className="mt-1 min-h-0 flex-1">
								<CashFlowChart points={chartPoints} loading={chartLoading} />
							</div>
						</div>
						<div className="border-line bg-surface flex min-h-0 flex-col overflow-hidden rounded-lg border p-4">
							<p className="text-fg mb-2 shrink-0 text-sm font-semibold">Breakdown</p>
							<div className="min-h-0 flex-1 overflow-hidden">
								<CategoryPie rows={barRows} />
							</div>
						</div>
					</div>
				</LoadingSwap>
			)}
		</div>
	);
}

function PagerPane({ swiping, children }) {
	return (
		<section className="bg-bg box-border h-full min-h-0 w-full min-w-full shrink-0 snap-start snap-always overflow-hidden">
			<div className={cn('home-pager-pane h-full min-h-0', swiping && 'is-swiping')}>
				{children}
			</div>
		</section>
	);
}

function PagerDots({ page, onPage }) {
	return (
		<div className="flex shrink-0 justify-center gap-1.5 py-1">
			{[0, 1].map((i) => (
				<button
					key={i}
					type="button"
					aria-label={i === 0 ? 'Dashboard' : 'Analytics'}
					aria-current={page === i ? 'true' : undefined}
					onClick={() => onPage(i)}
					className={cn(
						'h-1.5 cursor-pointer rounded-full transition-all',
						page === i ? 'bg-primary w-4' : 'bg-line w-1.5'
					)}
				/>
			))}
		</div>
	);
}

/**
 * Phone: two snap pages (Dashboard | Analytics) with dots under the greeting.
 * Desktop: one roomier two-column page. No vertical page scroll.
 */
export function DashboardHome({
	pager = false,
	greeting,
	name,
	balance,
	period,
	onPeriod,
	rangeLabel,
	moneyIn,
	moneyOut,
	net,
	chips,
	selectedChip,
	onChip,
	recent,
	recentLoading,
	chartPoints,
	chartLoading,
	barRows,
	breakdownLoading,
	breakdownError,
	showScan,
	onScan
}) {
	const pagerRef = useRef(null);
	const settleTimer = useRef(null);
	const [page, setPage] = useState(0);
	const [swiping, setSwiping] = useState(false);

	const pageOffset = (el) => {
		const width = el.clientWidth;
		if (!width) return 0;
		const progress = el.scrollLeft / width;
		return Math.abs(progress - Math.round(progress));
	};

	const settle = (el) => {
		const width = el.clientWidth;
		if (!width) return;
		const index = Math.min(1, Math.max(0, Math.round(el.scrollLeft / width)));
		const target = index * width;
		setPage(index);
		if (Math.abs(el.scrollLeft - target) > 2) {
			el.scrollTo({ left: target, behavior: 'smooth' });
		}
		setSwiping(false);
	};

	const goTo = (index) => {
		const el = pagerRef.current;
		if (!el) return;
		setSwiping(true);
		el.scrollTo({ left: index * el.clientWidth, behavior: 'smooth' });
		setPage(index);
	};

	const onPagerScroll = (e) => {
		const el = e.currentTarget;
		const width = el.clientWidth;
		if (width) setPage(Math.round(el.scrollLeft / width));
		setSwiping(pageOffset(el) > 0.03);
		clearTimeout(settleTimer.current);
		settleTimer.current = setTimeout(() => settle(el), 70);
	};

	useEffect(() => () => clearTimeout(settleTimer.current), []);

	// Re-snap after layout / resize so fractional widths do not leave a 1px peek
	// of the next pane (visible as a vertical line on the first page).
	useEffect(() => {
		if (!pager) return undefined;
		const el = pagerRef.current;
		if (!el) return undefined;

		const snap = () => {
			const width = el.clientWidth;
			if (!width) return;
			const index = Math.min(1, Math.max(0, Math.round(el.scrollLeft / width)));
			el.scrollLeft = index * width;
			setPage(index);
			setSwiping(false);
		};

		snap();
		const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(snap) : null;
		ro?.observe(el);
		window.addEventListener('resize', snap);
		return () => {
			ro?.disconnect();
			window.removeEventListener('resize', snap);
		};
	}, [pager]);

	const dash = (
		<DashboardPane
			balance={balance}
			moneyIn={moneyIn}
			moneyOut={moneyOut}
			chips={chips}
			selectedChip={selectedChip}
			onChip={onChip}
			recent={recent}
			recentLoading={recentLoading}
		/>
	);

	const stats = (
		<AnalyticsPane
			period={period}
			onPeriod={onPeriod}
			net={net}
			chartPoints={chartPoints}
			chartLoading={chartLoading}
			barRows={barRows}
			breakdownLoading={breakdownLoading}
			breakdownError={breakdownError}
		/>
	);

	return (
		<div className="flex min-h-0 flex-1 flex-col overflow-hidden">
			<PageHeader
				title={`${greeting}, ${name}`}
				description={rangeLabel}
				className="mb-1 shrink-0"
				settingsShortcut
				cornerAbove={pager}
				corner={pager ? <ProfileSwitcher className="min-w-0 flex-1" compact /> : null}
				actions={
					showScan ? (
						<Button variant="secondary" size="sm" className="h-8 shrink-0" onClick={onScan}>
							<ScanLine size={16} /> Scan
						</Button>
					) : null
				}
			/>

			{pager && <PagerDots page={page} onPage={goTo} />}

			{pager ? (
				<div
					ref={pagerRef}
					onScroll={onPagerScroll}
					style={{ WebkitOverflowScrolling: 'touch' }}
					className="home-pager-scroll flex min-h-0 w-full flex-1 snap-x snap-mandatory overflow-x-auto overflow-y-hidden overscroll-x-contain"
				>
					<PagerPane swiping={swiping}>{dash}</PagerPane>
					<PagerPane swiping={swiping}>{stats}</PagerPane>
				</div>
			) : (
				<div className="mt-3 grid min-h-0 flex-1 grid-cols-1 gap-6 overflow-hidden lg:grid-cols-2">
					{dash}
					{stats}
				</div>
			)}
		</div>
	);
}

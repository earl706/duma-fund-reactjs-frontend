import { useId, useState } from 'react';

import { cn } from '../../lib/format';
import { useTransactionSuggestions } from '../../lib/transactionSuggestions';
import { Input } from '../ui';

const MAX_VISIBLE_SUGGESTIONS = 5;

function HighlightMatch({ text, query }) {
	const needle = query.trim();
	if (!needle) return text;
	const at = text.toLowerCase().indexOf(needle.toLowerCase());
	if (at < 0) return text;
	return (
		<>
			{text.slice(0, at)}
			<mark className="text-fg bg-transparent font-semibold">
				{text.slice(at, at + needle.length)}
			</mark>
			{text.slice(at + needle.length)}
		</>
	);
}

/**
 * Text input with Google-style suggestions from existing transactions.
 *
 * Shows matches below the input once 1+ characters are typed. Up/Down
 * highlight an option; Enter or Tab accepts the highlighted option and stays
 * on the field (Enter again advances); Escape closes the list; click fills.
 */
export function TransactionSuggestionInput({
	field,
	value,
	onChange,
	className,
	...props
}) {
	const listboxId = useId();
	const [open, setOpen] = useState(false);
	const [activeIndex, setActiveIndex] = useState(-1);
	const trimmed = (value || '').trim();
	const { data } = useTransactionSuggestions(field, value, { enabled: open });
	const rawSuggestions = Array.isArray(data?.suggestions) ? data.suggestions : [];
	const needle = trimmed.toLowerCase();
	const suggestions = trimmed
		? rawSuggestions
				.filter((item) => item.toLowerCase().includes(needle))
				.slice(0, MAX_VISIBLE_SUGGESTIONS)
		: [];
	const hasSuggestions = trimmed.length > 0 && suggestions.length > 0;
	const showList = open && hasSuggestions;
	const highlighted =
		activeIndex >= 0 && activeIndex < suggestions.length ? activeIndex : -1;

	const choose = (suggestion) => {
		onChange?.(suggestion);
		setOpen(false);
		setActiveIndex(-1);
	};

	const handleChange = (event) => {
		onChange?.(event.target.value);
		setOpen(true);
		setActiveIndex(-1);
	};

	const handleFocus = () => {
		if (trimmed.length > 0) setOpen(true);
	};

	const handleBlur = (event) => {
		if (event.currentTarget.contains(event.relatedTarget)) return;
		setOpen(false);
		setActiveIndex(-1);
	};

	const handleKeyDown = (event) => {
		if (event.defaultPrevented || event.nativeEvent?.isComposing) return;
		if (event.key === 'ArrowDown' && hasSuggestions) {
			event.preventDefault();
			event.stopPropagation();
			if (!showList) {
				setOpen(true);
				setActiveIndex(0);
				return;
			}
			setActiveIndex((prev) => (prev >= suggestions.length - 1 ? 0 : prev + 1));
			return;
		}
		if (event.key === 'ArrowUp' && hasSuggestions) {
			event.preventDefault();
			event.stopPropagation();
			if (!showList) {
				setOpen(true);
				setActiveIndex(suggestions.length - 1);
				return;
			}
			setActiveIndex((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
			return;
		}
		if (event.key === 'Enter' || event.key === 'Tab') {
			if (event.key === 'Tab' && event.shiftKey) return;
			if (
				event.key === 'Enter' &&
				(event.shiftKey || event.metaKey || event.ctrlKey || event.altKey)
			) {
				return;
			}
			if (showList && highlighted >= 0) {
				event.preventDefault();
				event.stopPropagation();
				choose(suggestions[highlighted]);
			}
			return;
		}
		if (event.key === 'Escape' && showList) {
			event.preventDefault();
			event.stopPropagation();
			setOpen(false);
			setActiveIndex(-1);
		}
	};

	const ariaLabel = props['aria-label'];

	return (
		<div
			className={cn('relative overflow-visible', showList && 'z-50', className)}
			onBlur={handleBlur}
		>
			<Input
				{...props}
				value={value}
				onChange={handleChange}
				onFocus={handleFocus}
				onKeyDown={handleKeyDown}
				role="combobox"
				aria-autocomplete="list"
				aria-expanded={showList}
				aria-controls={showList ? listboxId : undefined}
				aria-activedescendant={
					showList && highlighted >= 0
						? `${listboxId}-option-${highlighted}`
						: undefined
				}
				autoComplete="off"
			/>
			{showList ? (
				<div
					id={listboxId}
					role="listbox"
					aria-label={ariaLabel ? `${ariaLabel} suggestions` : 'Suggestions'}
					className="border-line bg-surface absolute top-full right-0 left-0 z-[100] mt-1 max-h-56 overflow-y-auto rounded-md border py-1 shadow-lg"
				>
					{suggestions.map((suggestion, index) => (
						<button
							key={`${suggestion}-${index}`}
							id={`${listboxId}-option-${index}`}
							type="button"
							role="option"
							aria-selected={index === highlighted}
							tabIndex={-1}
							onMouseDown={(event) => event.preventDefault()}
							onMouseEnter={() => setActiveIndex(index)}
							onClick={() => choose(suggestion)}
							className={cn(
								'text-fg flex w-full cursor-pointer items-center px-3 py-1.5 text-left text-sm transition-colors',
								index === highlighted ? 'bg-primary/10' : 'hover:bg-surface-2'
							)}
						>
							<HighlightMatch text={suggestion} query={trimmed} />
						</button>
					))}
				</div>
			) : null}
		</div>
	);
}

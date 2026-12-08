import { useEffect, useId, useImperativeHandle, useRef, useState } from 'react';
import { Check, Minus } from 'lucide-react';

import { cn } from '../../lib/format';

const SIZES = {
	sm: { box: 'h-3.5 w-3.5', icon: 10, label: 'text-xs', description: 'text-[11px]' },
	md: { box: 'h-4 w-4', icon: 12, label: 'text-sm', description: 'text-xs' },
	lg: { box: 'h-5 w-5', icon: 14, label: 'text-sm', description: 'text-xs' }
};

/**
 * Branded checkbox. The native input stays in the DOM for keyboard and form
 * behavior, but is visually replaced by a token-based box so checked and
 * indeterminate states inherit --primary / --primary-fg in light and dark.
 *
 * Controlled: `checked` + `onChange`. Uncontrolled: `defaultChecked`.
 * `indeterminate` renders the mixed state used by select-all headers.
 * `label` / `description` render inline text; omit them for bare table cells.
 */
export function Checkbox({
	checked,
	defaultChecked,
	onChange,
	indeterminate = false,
	size = 'md',
	label,
	description,
	disabled = false,
	className,
	id,
	ref,
	'aria-label': ariaLabel,
	'aria-labelledby': ariaLabelledBy,
	'aria-describedby': ariaDescribedBy,
	...props
}) {
	const generatedId = useId();
	const inputId = id || generatedId;
	const labelId = label ? `${inputId}-label` : undefined;
	const descriptionId = description ? `${inputId}-description` : undefined;
	const inputRef = useRef(null);
	const [uncontrolledChecked, setUncontrolledChecked] = useState(Boolean(defaultChecked));
	const isControlled = checked !== undefined;
	const isChecked = isControlled ? Boolean(checked) : uncontrolledChecked;
	const showChecked = Boolean(indeterminate) || isChecked;
	const sizeStyle = SIZES[size] || SIZES.md;
	const hasText = Boolean(label || description);

	useEffect(() => {
		if (inputRef.current) inputRef.current.indeterminate = Boolean(indeterminate);
	}, [indeterminate]);

	useImperativeHandle(ref, () => inputRef.current, []);

	const handleChange = (event) => {
		if (!isControlled) setUncontrolledChecked(event.target.checked);
		onChange?.(event);
	};

	return (
		<label
			data-checkbox=""
			className={cn(
				'group relative inline-flex select-none',
				description ? 'items-start gap-2' : 'items-center gap-2',
				disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
				className
			)}
		>
			<span className="relative inline-flex shrink-0 items-center justify-center">
				<input
					{...props}
					ref={inputRef}
					id={inputId}
					type="checkbox"
					className="peer absolute inset-0 z-10 m-0 cursor-pointer opacity-0 disabled:cursor-not-allowed"
					checked={isControlled ? isChecked : undefined}
					defaultChecked={isControlled ? undefined : defaultChecked}
					onChange={handleChange}
					disabled={disabled}
					aria-label={ariaLabel}
					aria-labelledby={ariaLabelledBy || (ariaLabel ? undefined : labelId)}
					aria-describedby={
						[ariaDescribedBy, descriptionId].filter(Boolean).join(' ') || undefined
					}
				/>
				<span
					aria-hidden="true"
					className={cn(
						'inline-flex items-center justify-center rounded-sm border transition-colors duration-150',
						'peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary',
						sizeStyle.box,
						showChecked
							? 'border-primary bg-primary text-primary-fg'
							: 'border-line bg-surface text-transparent group-hover:border-primary/70',
						description && 'mt-0.5'
					)}
				>
					{indeterminate ? (
						<Minus size={sizeStyle.icon} strokeWidth={3} className="pointer-events-none" />
					) : (
						<Check
							size={sizeStyle.icon}
							strokeWidth={3}
							className={cn('pointer-events-none', !isChecked && 'opacity-0')}
						/>
					)}
				</span>
			</span>
			{hasText && (
				<span className="min-w-0">
					{label && (
						<span
							id={labelId}
							className={cn('text-fg block leading-4 font-medium', sizeStyle.label)}
						>
							{label}
						</span>
					)}
					{description && (
						<span
							id={descriptionId}
							className={cn('text-muted mt-0.5 block leading-4', sizeStyle.description)}
						>
							{description}
						</span>
					)}
				</span>
			)}
		</label>
	);
}

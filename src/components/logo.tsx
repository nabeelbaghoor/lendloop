export function Logo({ className = "h-7 w-7" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={className}>
      <rect width="32" height="32" rx="8" className="fill-emerald-700" />
      <path
        d="M11 16a5 5 0 0 1 5-5h4.5M21 16a5 5 0 0 1-5 5h-4.5"
        className="stroke-white"
        strokeWidth="2.5"
        strokeLinecap="round"
        fill="none"
      />
      <path d="m19 8.5 2.5 2.5-2.5 2.5M13 18.5 10.5 21l2.5 2.5" className="stroke-white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </svg>
  );
}

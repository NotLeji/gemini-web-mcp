interface IconProps {
  className?: string;
}

export function PatchMarkIcon({ className = "w-5 h-5" }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="2.5" y="2.5" width="19" height="19" rx="4" stroke="currentColor" strokeWidth="1.75" />
      <circle cx="12" cy="12" r="4.25" fill="var(--accent)" />
      <circle cx="12" cy="12" r="1.5" fill="var(--surface)" />
    </svg>
  );
}

export function ThemeIcon({ dark, className = "w-4 h-4" }: IconProps & { dark: boolean }) {
  if (dark) {
    return (
      <svg className={className} viewBox="0 0 20 20" fill="none" aria-hidden="true">
        <path
          d="M14.8 12.6A5.6 5.6 0 0 1 7.4 5.2a5.8 5.8 0 1 0 7.4 7.4Z"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  return (
    <svg className={className} viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <circle cx="10" cy="10" r="3.5" stroke="currentColor" strokeWidth="1.7" />
      <path
        d="M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M15.3 4.7l-1.4 1.4M6.1 13.9l-1.4 1.4"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function CopyIcon({ copied, className = "w-4 h-4" }: IconProps & { copied: boolean }) {
  if (copied) {
    return (
      <svg className={className} viewBox="0 0 20 20" fill="none" aria-hidden="true">
        <path
          d="M4.5 10.5 8.2 14.2 15.5 6.3"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  return (
    <svg className={className} viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <rect x="7" y="7" width="9" height="9" rx="2" stroke="currentColor" strokeWidth="1.6" />
      <path
        d="M13 4.5H5.5a1.5 1.5 0 0 0-1.5 1.5V13"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

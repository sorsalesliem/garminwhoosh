interface LogoProps {
  size?: number;
  className?: string;
}

export function GarminWhooshLogo({ size = 36, className = "" }: LogoProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-label="GarminWhoosh logo"
      className={className}
    >
      <defs>
        <linearGradient
          id="gw-logo-bg"
          x1="6"
          y1="6"
          x2="58"
          y2="58"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#0f172a" />
          <stop offset="100%" stopColor="#090d16" />
        </linearGradient>
        <linearGradient
          id="gw-logo-accent"
          x1="12"
          y1="12"
          x2="52"
          y2="52"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#22d3ee" />
          <stop offset="55%" stopColor="#2dd4bf" />
          <stop offset="100%" stopColor="#34d399" />
        </linearGradient>
      </defs>
      <rect
        x="2"
        y="2"
        width="60"
        height="60"
        rx="16"
        fill="url(#gw-logo-bg)"
        stroke="url(#gw-logo-accent)"
        strokeWidth="2.5"
      />
      <path
        d="M46.5 21.5A18 18 0 1 0 49.8 34.5"
        stroke="url(#gw-logo-accent)"
        strokeWidth="3.75"
        strokeLinecap="round"
      />
      <path
        d="M41.5 16.5L47.5 22L49.5 14.5"
        stroke="#22d3ee"
        strokeWidth="3.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M19 33H24.5L28 24.5L33 41L37.5 30L40.5 33H46"
        stroke="#f8fafc"
        strokeWidth="3.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M36 48.5H45.5"
        stroke="#34d399"
        strokeWidth="2.75"
        strokeLinecap="round"
        opacity="0.85"
      />
    </svg>
  );
}

// Small line icons for the deck (24px grid, drawn with currentColor).

type P = { size?: number };
const base = (size = 16) => ({
  width: size,
  height: size,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
});

/** FuturEvo family mark: a play head between widening waves. */
export function LogoMark({ size = 24 }: P) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="fec-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ffd79a" />
          <stop offset="1" stopColor="#ffb547" />
        </linearGradient>
      </defs>
      <path d="M10.2 9.2v5.6l4.6-2.8z" fill="url(#fec-g)" stroke="url(#fec-g)" strokeWidth="1" strokeLinejoin="round" />
      <path d="M7.5 7.5a6.4 6.4 0 0 0 0 9" stroke="url(#fec-g)" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M16.5 7.5a6.4 6.4 0 0 1 0 9" stroke="url(#fec-g)" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M4.5 4.5a10.6 10.6 0 0 0 0 15" stroke="url(#fec-g)" strokeWidth="1.4" strokeLinecap="round" opacity="0.55" />
      <path d="M19.5 4.5a10.6 10.6 0 0 1 0 15" stroke="url(#fec-g)" strokeWidth="1.4" strokeLinecap="round" opacity="0.55" />
    </svg>
  );
}

export const IconImport = ({ size }: P) => (
  <svg {...base(size)}>
    <rect x="3" y="5" width="18" height="14" rx="2.5" />
    <path d="M12 9v6M9 12h6" />
  </svg>
);

export const IconText = ({ size }: P) => (
  <svg {...base(size)}>
    <path d="M5 6.5V5h14v1.5M12 5v14M9.5 19h5" />
  </svg>
);

export const IconCaptions = ({ size }: P) => (
  <svg {...base(size)}>
    <rect x="3" y="5" width="18" height="14" rx="2.5" />
    <path d="M7 15h4M13 15h4M7 11.5h2M11 11.5h6" />
  </svg>
);

export const IconTrim = ({ size }: P) => (
  <svg {...base(size)}>
    <path d="M3 12h3l1.5-5 2 10 2-7 1.5 2H14" />
    <path d="M17 7l4 10M21 7l-4 10" opacity=".75" />
  </svg>
);

export const IconMusic = ({ size }: P) => (
  <svg {...base(size)}>
    <path d="M9 18V6l11-2v12" />
    <circle cx="6.5" cy="18" r="2.5" />
    <circle cx="17.5" cy="16" r="2.5" />
  </svg>
);

export const IconTransition = ({ size }: P) => (
  <svg {...base(size)}>
    <rect x="3" y="6" width="8" height="12" rx="1.5" />
    <rect x="13" y="6" width="8" height="12" rx="1.5" opacity=".55" />
    <path d="M9.5 12h5M12.5 10l2 2-2 2" />
  </svg>
);

export const IconSparkle = ({ size }: P) => (
  <svg {...base(size)}>
    <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" />
    <path d="M19 15l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z" opacity=".7" />
  </svg>
);

export const IconCanvas = ({ size }: P) => (
  <svg {...base(size)}>
    <rect x="7" y="3" width="10" height="18" rx="2" />
    <path d="M3 8v8M21 8v8" opacity=".5" />
  </svg>
);

export const IconExport = ({ size }: P) => (
  <svg {...base(size)}>
    <path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14" />
  </svg>
);

/** 画面: a frame with crop corners. */
export function IconPicture({ size }: P) {
  return (
    <svg {...base(size)}>
      <path d="M6 3v13a2 2 0 0 0 2 2h13" />
      <path d="M3 6h13a2 2 0 0 1 2 2v13" />
      <path d="m9.5 13.5 2-2.5 2 2 1.5-1.5" />
    </svg>
  );
}

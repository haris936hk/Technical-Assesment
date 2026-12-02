const paths = {
  brand: <><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M9 3v18m3.5-12h3m-3 4h3" /></>,
  file: <><path d="M13.5 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8.5L13.5 3Z" /><path d="M13 3v6h6M9 13h6m-6 4h6" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  upload: <path d="M12 15V3m-4 4 4-4 4 4M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4" />,
  check: <path d="m5 12 4 4L19 6" />,
  arrow: <path d="M4 12h15m-6-6 6 6-6 6" />,
  library: <><rect x="3" y="4" width="4" height="16" rx="1" /><rect x="8" y="4" width="4" height="16" rx="1" /><path d="m15 5 3.5-1L23 19l-3.5 1z" /></>,
  user: <><circle cx="12" cy="8" r="3.5" /><path d="M5 20v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1" /></>,
  save: <><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h12l4 4v12a2 2 0 0 1-2 2Z" /><path d="M7 21v-7h10v7M7 3v5h9V3" /></>,
  share: <><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8" /><circle cx="9" cy="7" r="4" /></>,
  lock: <><rect x="5" y="10" width="14" height="11" rx="2" /><path d="M8 10V7a4 4 0 1 1 8 0v3m-4 4v3" /></>,
  bold: <path d="M6 12h7.5a4 4 0 0 0 0-8H6v16h8a4 4 0 0 0 0-8H6Z" />,
  italic: <path d="M11 4h8M5 20h8m2-16L9 20" />,
  underline: <path d="M6 4v7a6 6 0 0 0 12 0V4M4 21h16" />,
  heading: <path d="M4 5v14m10-14v14M4 12h10m4 1 2-2v8m-2 0h4" />,
  bullets: <><path d="M9 6h11M9 12h11M9 18h11" /><circle cx="4" cy="6" r=".8" /><circle cx="4" cy="12" r=".8" /><circle cx="4" cy="18" r=".8" /></>,
  numbered: <path d="M10 6h10m-10 6h10m-10 6h10M3 5l2-1v4m-2 0h4m-4 5a2 2 0 0 1 4 0c0 2-4 2-4 5h4" />,
  alert: <><circle cx="12" cy="12" r="9" /><path d="M12 7.5v5m0 4h.01" /></>,
  history: <><path d="M3 11a9 9 0 1 1 2.6 7M3 5v6h6m3-4v5l3 2" /></>,
};

export type IconName = keyof typeof paths;

export function WorkspaceSymbols() {
  return <svg className="icon-symbols" aria-hidden="true" focusable="false" width="0" height="0">
    <defs>{(Object.keys(paths) as IconName[]).map(name => <symbol key={name} id={`folio-icon-${name}`} viewBox="0 0 24 24">{paths[name]}</symbol>)}</defs>
  </svg>;
}

export function Icon({ name }: { name: IconName }) {
  return <svg className="icon" aria-hidden="true" focusable="false" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <use href={`#folio-icon-${name}`} />
  </svg>;
}

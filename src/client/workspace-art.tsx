const paths = {
  brand: <><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M9 3v18m3.5-12h3m-3 4h3" /></>,
  file: <><path d="M13.5 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8.5L13.5 3Z" /><path d="M13 3v6h6M9 13h6m-6 4h6" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  upload: <path d="M12 15V3m-4 4 4-4 4 4M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4" />,
  check: <path d="m5 12 4 4L19 6" />,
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

export function WelcomeArt() {
  return <svg className="welcome-art" aria-hidden="true" focusable="false" width="300" height="188" viewBox="0 0 300 188" fill="none">
    <ellipse cx="150" cy="162" rx="94" ry="13" className="art-shadow" />
    <path d="M39 111c-25-39 16-73 77-80M183 151c47-4 85-19 88-54" className="art-detail" strokeDasharray="2 6" />
    <path d="M50 62v18m-9-9h18m194 22v16m-8-8h16M218 39v10m-5-5h10" className="art-detail" />
    <circle cx="72" cy="128" r="3" className="art-detail" />
    <circle cx="238" cy="61" r="2" className="art-detail" />
    <g transform="rotate(-13 133 95)">
      <rect x="83" y="36" width="100" height="118" rx="9" className="art-back" />
      <path d="M96 56h49m-49 9h34" className="art-rule" />
    </g>
    <g transform="rotate(9 161 96)">
      <path d="M119 28h69l24 24v104a8 8 0 0 1-8 8h-85a8 8 0 0 1-8-8V36a8 8 0 0 1 8-8Z" className="art-paper" />
      <path d="M188 28v18a6 6 0 0 0 6 6h18" className="art-fold" />
      <path d="M130 58h32" className="art-heading" />
      <path d="M129 76h65m-65 10h65m-65 10h44m-44 20h65m-65 10h65m-65 10h37" className="art-rule" />
    </g>
    <g transform="rotate(21 216 141)">
      <path d="m187 162 7-14 53-43a5 5 0 0 1 7 8l-53 44-14 5Z" className="art-pencil" />
      <path d="m194 148 7 9m41-48 7 8" className="art-pencil-detail" />
    </g>
  </svg>;
}

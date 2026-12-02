# Design

## Context

See [proposal.md](proposal.md) for motivation. `src/client/workspace.tsx` renders the account switcher, document library, welcome views, and Tiptap editor and reader. The editor already has a named formatting toolbar, native `focusgroup` detection, and a roving-tabindex fallback. `src/client/style.css` owns the shell and rich-text presentation. The workspace remains hidden until its account context is verified; that boundary applies to any new presentation.

## Goals / Non-Goals

**Goals:** A single visual system for the shell, library, editor, and reader; readable document typography; accessible SVG iconography; and usable layout and focus at narrow widths and browser zoom.

**Non-Goals:** Replace Tiptap, redesign account switching or sharing, add editing commands, introduce a component framework or icon dependency, or change request, authorization, revision, or recovery logic.

## Decisions

### 1. Build one editorial shell with a document-first main pane

Use semantic CSS custom properties for canvas, paper, ink, muted text, accent, borders, focus, and state colors; share typography and spacing across views. Keep warm neutral surfaces and green for primary actions, not decoration. Use a serif display face for welcome and document headings and a sans-serif UI face for controls; provide local fallback stacks. Use borders and whitespace for separation, reserving shadows for the document surface rather than boxing every section.

Keep the active demo account visible in the header. On wide screens, put **New document**, the two library groups, and import in a bounded rail alongside a centered reading surface. Give the selected row a marker as well as a tinted background and retain `aria-current`. The owner view foregrounds the labeled title field, toolbar, document body, and **Save** with its status; the reader uses the same document typography and measure but shows its title and **Read-only** access without edit, save, share, or grant controls. Keep owner-only sharing after the editor controls in a secondary section. Use a lightweight SVG illustration and succinct instructions for the welcome views, not a separate landing page.

**Alternative:** A dashboard of equal-weight cards would give library metadata and secondary actions the same emphasis as the document. Keep one dominant surface instead.

### 2. Reuse SVGs without making them carry names or state alone

Use a local, consistent line-icon set for the document rows, common actions, and the six formatting controls. Reuse repeated shapes as named SVG symbols with `<use>` and `currentColor`; keep the one-off welcome illustration as its own SVG. Hide decorative artwork and the SVG inside named buttons from assistive technology. Keep visible text for **New document**, **Import**, **Save**, and **Share**. Formatting buttons may be icon-only; preserve their existing names with `aria-label` and give them a native `title` tooltip. Tooltips are supplemental, not required for operation.

Preserve the toolbar's single Tab stop, Left/Right wrapping (including RTL), Home/End, and grouped controls. Keep native `focusgroup` when supported and install only the existing roving fallback otherwise. Drive visual toggle styling from `aria-pressed` and give the pressed state a visible boundary or marker. Do not change formatting commands or selection behavior.

**Alternative:** A third-party icon package or CSS-driven icon engine would add dependency or compatibility work for a small, fixed set. Local SVGs work without either.

### 3. Let the layout reflow without moving focus out of order

Use Grid for the library and main pane, with a shrinkable main track, and stack them in DOM order when their minimum readable widths no longer fit. Use wrapping Flexbox for toolbar groups, action rows, and account controls so all actions remain reachable at narrow widths; do not add a drawer, overflow menu, or CSS visual reordering. Keep the skip link operational, bound the reading measure, allow long titles and filenames to wrap, and keep horizontal scrolling off the page. Retain the native labeled file input and visible `.txt` limits. Size targets for touch, keep offset `:focus-visible` outlines, and avoid motion that users have to wait through or need to disable.

**Alternative:** A narrow-screen library drawer would save vertical space but introduce a second navigation mode, additional focus handling, and disclosure state. Stack the existing regions and keep the skip link.

### 4. Render the existing states directly and preserve privacy gates

Show save and recovery feedback beside the affected controls, with short text, an appropriate icon, and the existing retry, check, restore, discard, or reload actions. Keep save status announced as a status and reserve alerts for errors; do not show success for an unconfirmed save. Use text or shape as well as color for selected, pressed, read-only, and warning states. Target at least 4.5:1 contrast for ordinary text and 3:1 for meaningful icons, control boundaries, and focus indicators. Use borders or system-color outlines in forced-colors mode instead of depending on shadows or fills.

Derive presentation from the existing state and permission checks; do not derive new account state in the shell or mount stale protected views to animate transitions. Keep verification, owner/reader rendering, and draft restore eligibility where they are enforced today.

**Alternative:** Global toasts and a separate view-state store would detach recovery actions from their context and duplicate sensitive state. Keep feedback inline and render from the existing state.

## Risks / Trade-offs

- **A long library on mobile pushes the editor below the fold** → Keep the skip link keyboard-accessible, avoid nested scroll regions, and check a populated library at narrow widths.
- **Icon-only controls are harder to recognize** → Use conventional glyphs, preserve button names and pressed state, and verify the toolbar by keyboard and in the accessibility tree.
- **Polished surfaces can obscure selection or failures** → Verify both contrast and non-color cues, including when forced colors remove shadows and background fills.
- **Markup changes can regress account isolation or discard drafts** → Keep the existing verification and recovery gates, and run the workspace and recovery browser regressions.

## Verification

Inspect signed-out and empty views, a populated library, the owner editor, and the shared reader in a real browser at desktop and 320 CSS pixels, including long names and browser zoom. Check keyboard order, skip navigation, toolbar navigation and formatting, focus visibility, contrast, and forced colors. Exercise import, save and reopen, sharing, conflict and interrupted-save recovery, and account switching with the existing `test/e2e/workspace.spec.ts` and `test/e2e/recovery.spec.ts` coverage.

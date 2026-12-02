# Tasks

## 1. Workspace shell and library

- [x] 1.1 Define the editorial color, typography, spacing, border, and focus tokens in `src/client/style.css`, and apply them to the Folio header and workspace shell. Verify that the active demo account remains visible and that text and focus indicators meet the design's contrast targets.
- [x] 1.2 Add shared local SVG symbols and a decorative welcome illustration without a runtime dependency. Apply them to the brand, library, and welcome states; verify in the browser that artwork scales and does not add names or focus stops to surrounding controls.
- [x] 1.3 Establish the hierarchy of **New document**, **Owned**, **Shared with me**, and text import, preserving the labeled native file control and visible limits. Verify in a populated library that the selected entry is identifiable in forced colors and that account switching, creating, opening, and importing remain operable.

## 2. Editor, reader, and state feedback

- [x] 2.1 Style a common reading surface for owner and recipient views. Place the owner's title, content, and **Save** action ahead of secondary sharing controls; make **Read-only** explicit for recipients. Verify a saved formatted document renders in both views and the recipient sees no edit, save, sharing, or grant controls.
- [x] 2.2 Apply the SVG icon system to all six formatting buttons, keeping accessible action names, native tooltip fallback, and pressed styling sourced from `aria-pressed`. Preserve native `focusgroup` and the existing fallback; verify a single Tab stop, arrow wrapping, Home/End, keyboard activation, and a recognizable pressed state in forced colors. Add a focused browser regression for keyboard operation and accessible names.
- [x] 2.3 Style the existing save, error, conflict, and recovery notices beside their controls without changing state transitions or announcements. Verify that an interrupted save is visibly distinct from success, check and retry remain actionable, and a conflict or draft restore preserves the draft until the user explicitly acts.

## 3. Responsive layout and keyboard flow

- [x] 3.1 Make library and main regions stack in DOM order when the two-column shell no longer fits; wrap the toolbar and action rows without hiding controls. Add a focused browser regression at 320 CSS pixels with a long title and filename, checking that the page does not scroll horizontally and applicable actions remain reachable; also inspect reflow at desktop zoom.
- [x] 3.2 Preserve a working skip link, visible offset focus outlines, and appropriately sized touch targets. Verify keyboard order from account selection through the library to the editor, that the skip link bypasses the library, and that focus remains visible in forced colors.

## 4. Integrated verification

- [x] 4.1 Run `npm run check` and the scoped workspace and recovery Playwright specs (`npm run test:e2e -- test/e2e/workspace.spec.ts test/e2e/recovery.spec.ts`). Verify the combined presentation changes preserve account isolation, document operations, read-only restrictions, and recovery behavior.
- [x] 4.2 Inspect the actual browser surface on desktop and narrow viewports across signed-out, empty, populated, editor, reader, and recovery states. Confirm that typography, visual hierarchy, contrast, and accessible controls remain consistent across the state transitions.

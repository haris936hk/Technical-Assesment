# Proposal

## Why

Folio already supports writing, importing, and sharing documents, but those actions compete with workspace decoration and similarly weighted controls. Give the library, editor, and reader a consistent visual hierarchy that helps users start writing and keeps ownership, save state, and recovery actions easy to recognize.

## What Changes

- Give Folio a modern editorial identity: warm paper surfaces, deep ink, a restrained green accent, consistent typography and spacing, and a small decorative SVG illustration in welcome states.
- Make **New document** the library's primary action, keep text import easy to find, and make **Owned**, **Shared with me**, and the current document visually distinct.
- Give editing and reading the same document-first layout. Use a consistent SVG icon family for repeated actions and text formatting, keep important action labels visible, and preserve the reader's read-only experience.
- Make account, save, error, conflict, and draft-recovery states understandable without relying on color. Keep keyboard focus visible, provide accessible names for icon-only controls, and let core flows reflow on narrow screens and at browser zoom.
- Preserve existing account verification, permissions, editor capabilities, import limits, and save and recovery semantics. No API, persistence, or permission changes.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `document-workspace`: Add explicit requirements for responsive reflow, keyboard-operable controls, accessible icon names, and visual state cues that do not rely on color alone. Existing document and account requirements remain unchanged.

## Impact

The React workspace, formatting toolbar, CSS, and local SVG assets change. Existing workspace behavior tests remain relevant; visual and keyboard verification will cover welcome, library, owner, reader, and recovery states. No new runtime package or remote asset is required for the SVGs.

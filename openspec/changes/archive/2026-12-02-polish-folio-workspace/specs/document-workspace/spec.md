# Spec Delta

## ADDED Requirements

### Requirement: Reflow the workspace at narrow widths

The workspace SHALL keep account selection, the library, import controls, the editor and reader, and applicable save, sharing, and recovery controls reachable without horizontal page scrolling at a viewport width of 320 CSS pixels, including when browser zoom reduces the effective viewport to that width.

#### Scenario: Use a narrow workspace with long names
- **GIVEN** the workspace has a document with a long title and a selected text file with a long filename
- **WHEN** the available viewport narrows to 320 CSS pixels, directly or through browser zoom
- **THEN** the title, file picker, formatting controls, and applicable document actions fit or wrap without forcing horizontal page scrolling or hiding controls

### Requirement: Operate workspace controls by keyboard

The workspace SHALL let keyboard users bypass the library, reach and operate the controls available to their account in a logical order, and see which control has focus. The formatting toolbar SHALL provide one Tab stop, horizontal arrow-key navigation, and Home and End navigation.

#### Scenario: Format text without a pointer
- **GIVEN** an owner opens an editable document
- **WHEN** the owner uses the skip link, tabs into the formatting toolbar, uses the arrow keys or Home and End, and activates a format by keyboard
- **THEN** focus is visible, the chosen format is applied, and Tab can continue out of the toolbar without stopping on each button

### Requirement: Name icon-only controls

Each icon-only control SHALL have an accessible name that describes its action. Decorative icons and illustrations SHALL NOT be announced separately from their accompanying content.

#### Scenario: Inspect formatting controls with assistive technology
- **WHEN** a user navigates the formatting toolbar with a screen reader or inspects its accessibility tree
- **THEN** each control is identified by its formatting action, such as Bold or Bulleted list, and its decorative SVG is not announced separately

### Requirement: Make workspace state distinguishable without color

The workspace SHALL distinguish the current document, active formatting, document access, and save and recovery states using text or a visual marker in addition to any color difference. These cues SHALL remain distinguishable in forced-colors mode.

#### Scenario: Identify selection and access in forced colors
- **WHEN** a user opens a document with forced colors enabled
- **THEN** the selected library entry is distinguishable without its background tint, the document shows whether the user can edit or only read it, and any active formatting control is distinguishable without its fill color

#### Scenario: Distinguish an interrupted save from a confirmed save
- **GIVEN** an owner's save outcome is unknown
- **WHEN** the editor presents the save state
- **THEN** visible text distinguishes uncertainty from a confirmed save, and the existing check and retry actions are identifiable without relying on color

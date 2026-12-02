# Spec Delta

## Purpose

Give users a browser workspace to write formatted documents, start drafts from plain-text files, and share saved documents with another account.

## ADDED Requirements

### Requirement: Demo account selection

The system SHALL provide at least two distinct, explicitly labeled demo accounts. The workspace SHALL show which account is active and apply that account's ownership and grants.

#### Scenario: Switch between demo accounts
- **GIVEN** one demo account is active
- **WHEN** the user switches to the other account
- **THEN** the workspace identifies the newly active account and shows only the documents that account owns or can read

### Requirement: Create and save documents

An active user SHALL be able to create an owned document, edit its title and content, explicitly save the changes, and reopen the last saved version from the workspace.

#### Scenario: Save and reopen a renamed document
- **WHEN** a user creates a blank document, changes its title and content, saves it, and reopens it from **Owned**
- **THEN** the editor opens the same document with the saved title and content

### Requirement: Edit and preserve rich text

The editor SHALL support bold, italic, underline, headings, bulleted lists, and numbered lists. Saved formatting and list structure SHALL remain visible when an authorized user reopens the document.

#### Scenario: Reopen formatted content
- **WHEN** an owner saves a document using each supported formatting option and reopens it after refreshing the browser
- **THEN** each formatted span, heading, and list is preserved

### Requirement: Protect saved changes from stale edits

The system SHALL reject saves based on an older version. On conflict the editor SHALL tell the user that a newer version exists and keep the unsaved draft available until the user chooses to discard or reload it.

#### Scenario: Save from two tabs
- **GIVEN** the owner opens the same saved revision in two tabs
- **WHEN** the owner saves different edits in the first tab and then tries to save from the second tab
- **THEN** the second save is rejected, the second tab retains its unsaved draft and shows a conflict, and the first tab's saved version remains unchanged

### Requirement: Import a plain-text file

The system SHALL accept one nonempty UTF-8 `.txt` file up to 256 KiB and 2,000 lines per upload. It SHALL create and open a new document owned by the active user, using the filename without its extension as the initial title or `Untitled` if that leaves no title. It SHALL preserve line breaks, treat the content as literal text, and state the supported type and limits in the UI and README.

#### Scenario: Import and edit a file
- **WHEN** a user uploads `notes.txt` containing multiple lines, including a blank line and text that resembles markup
- **THEN** the system opens a new editable document titled `notes` with the line breaks and literal text preserved

#### Scenario: Reject an invalid upload without creating a document
- **WHEN** a user submits an unsupported extension, invalid UTF-8, an empty or whitespace-only file, multiple files, or a file beyond the byte or line limit
- **THEN** the import reports the reason for rejection and creates no document

### Requirement: Share a document with another account

A document owner SHALL be able to grant read-only access to another demo account. The workspace SHALL distinguish **Owned** from **Shared with me**. A recipient SHALL be able to read the saved document, including its formatting, without being offered edit or share controls.

#### Scenario: Grant access and open as the recipient
- **GIVEN** an owner has saved a formatted document
- **WHEN** the owner grants the other account access and that account opens the workspace
- **THEN** the document appears under **Owned** for the owner and **Shared with me** for the recipient, who can open and read the saved formatted content

#### Scenario: Grant access twice
- **WHEN** the owner grants the same account access twice
- **THEN** the recipient sees one shared document entry and the grant remains read-only

### Requirement: Enforce document access on the server

The server SHALL require an active session for document operations. It SHALL restrict saves and sharing to the owner, and restrict reads to the owner and granted recipients, including direct requests outside the workspace UI.

#### Scenario: Deny unauthenticated and ungranted access
- **WHEN** a client with no active session requests a document, or an account without a grant requests another account's private document by ID
- **THEN** the request is rejected and reveals no document title or content

#### Scenario: Deny direct mutation by a read-only recipient
- **GIVEN** a recipient has a read-only grant
- **WHEN** the recipient calls the save or grant operation directly
- **THEN** the server rejects the request and changes neither the document nor its grants

### Requirement: Retain documents and sharing across restarts

The system SHALL retain saved titles, rich text, ownership, and sharing grants across application and database restarts when the configured data store is preserved.

#### Scenario: Reopen a shared document after restart
- **GIVEN** an owner has saved and shared a formatted document
- **WHEN** the application and database restart using the same data store and the accounts sign in again
- **THEN** the owner can reopen the document for editing and the recipient can reopen the same saved version read-only

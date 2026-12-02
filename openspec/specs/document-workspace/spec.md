# document-workspace Specification

## Purpose

Give users a browser workspace to write formatted documents, start drafts from plain-text files, and share saved documents with another account.

## Requirements

### Requirement: Demo account selection

The system SHALL provide at least two distinct, explicitly labeled demo accounts. The workspace SHALL show which account is active and apply that account's ownership and grants. A successful switch SHALL clear the previous account's view in every tab sharing that browser session. Late responses and browser history restoration SHALL NOT reveal the previous account's state; tabs SHALL show only data authorized for the freshly verified account.

#### Scenario: Switch between demo accounts
- **GIVEN** one demo account is active
- **WHEN** the user switches to the other account
- **THEN** the workspace identifies the newly active account and shows only the documents that account owns or can read

#### Scenario: Switch clears the other tab in the same session
- **GIVEN** two tabs share the same browser session and the second tab shows the active account's private library, an unsaved draft, and an outstanding document request
- **WHEN** the first tab successfully switches to the other account and the old request's response arrives late
- **THEN** both tabs show the new active account without exposing the prior account's private titles, saved content, or drafts; the late response does not bring any of them back

#### Scenario: Restore a prior account's page through history
- **GIVEN** a tab left a page displaying private content and another tab switched accounts in their shared browser session
- **WHEN** the first tab returns to that page through browser history
- **THEN** no prior-account content is displayed, even briefly, while the active account is being verified or after the new account is identified

### Requirement: Create and save documents

An active user SHALL be able to create an owned document, edit its title and content, explicitly save the changes, and reopen the last saved version from the workspace. Retrying the same interrupted create SHALL resolve to the same document rather than create a duplicate; an intentional new create remains a separate action.

#### Scenario: Save and reopen a renamed document
- **WHEN** a user creates a blank document, changes its title and content, saves it, and reopens it from **Owned**
- **THEN** the editor opens the same document with the saved title and content

#### Scenario: Retry a create after the successful response is lost
- **GIVEN** a create committed, but the browser did not receive the response
- **WHEN** the user retries that create
- **THEN** the original document opens and appears only once under **Owned**

### Requirement: Edit and preserve rich text

The editor SHALL support bold, italic, underline, headings, bulleted lists, and numbered lists. Saved formatting and list structure SHALL remain visible when an authorized user reopens the document.

#### Scenario: Reopen formatted content
- **WHEN** an owner saves a document using each supported formatting option and reopens it after refreshing the browser
- **THEN** each formatted span, heading, and list is preserved

### Requirement: Protect saved changes from stale edits

The system SHALL reject saves based on an older version. On conflict the editor SHALL tell the user that a newer version exists and keep the unsaved draft available until the user chooses to discard or reload it. A retry of an interrupted save SHALL NOT overwrite a newer saved revision.

#### Scenario: Save from two tabs
- **GIVEN** the owner opens the same saved revision in two tabs
- **WHEN** the owner saves different edits in the first tab and then tries to save from the second tab
- **THEN** the second save is rejected, the second tab retains its unsaved draft and shows a conflict, and the first tab's saved version remains unchanged

#### Scenario: Another tab saves before retry of an uncommitted save
- **GIVEN** an interrupted save did not commit, and a second tab saved a newer revision
- **WHEN** the first tab retries its interrupted save
- **THEN** the retry reports a revision conflict, preserves the first tab's draft, and leaves the second tab's revision unchanged

### Requirement: Import a plain-text file

The system SHALL accept one nonempty UTF-8 `.txt` file up to 256 KiB and 2,000 lines per upload. It SHALL create and open a new document owned by the active user, using the filename without its extension as the initial title or `Untitled` if that leaves no title. It SHALL preserve line breaks, treat the content as literal text, and state the supported type and limits in the UI and README. Retrying the same interrupted import SHALL resolve to a single document.

#### Scenario: Import and edit a file
- **WHEN** a user uploads `notes.txt` containing multiple lines, including a blank line and text that resembles markup
- **THEN** the system opens a new editable document titled `notes` with the line breaks and literal text preserved

#### Scenario: Reject an invalid upload without creating a document
- **WHEN** a user submits an unsupported extension, invalid UTF-8, an empty or whitespace-only file, multiple files, or a file beyond the byte or line limit
- **THEN** the import reports the reason for rejection and creates no document

#### Scenario: Retry an import after the successful response is lost
- **GIVEN** a valid file import committed, but the browser did not receive the response
- **WHEN** the user retries that import with the same file
- **THEN** the originally imported document opens with its text intact and only one document was created for the action

### Requirement: Share a document with another account

A document owner SHALL be able to grant read-only access to another demo account. The workspace SHALL distinguish **Owned** from **Shared with me**. A recipient SHALL be able to read the saved document, including its formatting, without being offered edit or share controls. Reopening or refreshing SHALL show the latest saved revision without a new grant. The grant list SHALL NOT be disclosed to recipients in the workspace or the API.

#### Scenario: Grant access and open as the recipient
- **GIVEN** an owner has saved a formatted document
- **WHEN** the owner grants the other account access and that account opens the workspace
- **THEN** the document appears under **Owned** for the owner and **Shared with me** for the recipient, who can open and read the saved formatted content

#### Scenario: Grant access twice
- **WHEN** the owner grants the same account access twice
- **THEN** the recipient sees one shared document entry and the grant remains read-only

#### Scenario: Reopen after the owner saves again
- **GIVEN** the recipient has opened a shared document and the owner has saved a new title and formatted content without changing the grant
- **WHEN** the recipient reopens or refreshes the document
- **THEN** the recipient sees the later title and formatting and still has read-only access, without a new grant

#### Scenario: Only the owner can see the grant list
- **GIVEN** a document has a read-only grant
- **WHEN** the recipient opens it in the workspace or requests its details from the API
- **THEN** neither view discloses the grant list or recipient entries, while the owner can still see the grant in the owner view

### Requirement: Enforce document access on the server

The server SHALL require an active session for document operations. It SHALL restrict saves and sharing to the owner, and restrict reads to the owner and granted recipients, including direct requests outside the workspace UI. Requests made under the previous account context SHALL NOT be performed as the new account after a switch.

#### Scenario: Deny unauthenticated and ungranted access
- **WHEN** a client with no active session requests a document, or an account without a grant requests another account's private document by ID
- **THEN** the request is rejected and reveals no document title or content

#### Scenario: Deny direct mutation by a read-only recipient
- **GIVEN** a recipient has a read-only grant
- **WHEN** the recipient calls the save or grant operation directly
- **THEN** the server rejects the request and changes neither the document nor its grants

#### Scenario: Reject a mutation submitted from the old account context
- **GIVEN** a tab still holds a create or import action from before the shared session switched accounts
- **WHEN** that action reaches the server with the new account's session
- **THEN** it is rejected and does not create a document for either account

### Requirement: Retain documents and sharing across restarts

The system SHALL retain saved titles, rich text, ownership, and sharing grants across application and database restarts when the configured data store is preserved.

#### Scenario: Reopen a shared document after restart
- **GIVEN** an owner has saved and shared a formatted document
- **WHEN** the application and database restart using the same data store and the accounts sign in again
- **THEN** the owner can reopen the document for editing and the recipient can reopen the same saved version read-only

### Requirement: Recover an account's unsaved draft

An account's unsaved title and content SHALL remain recoverable in the tab where they were edited across account switches, while that tab's browser storage is retained. The workspace SHALL offer explicit restore or discard only after verifying that the original account is active and can edit the document. Restoring SHALL keep the draft's save base and SHALL NOT save automatically.

#### Scenario: Switch back and restore a draft
- **GIVEN** the owner edits a document without saving in one tab and switches to the other account in another tab of the same session
- **WHEN** the owner switches back and reopens the document in the editing tab
- **THEN** the owner can restore the unsaved title and formatted content or discard them; restoring the draft does not change the saved document

#### Scenario: Restore a draft after another tab saves a newer revision
- **GIVEN** a tab retains the owner's unsaved draft and another tab saves a newer version before the owner restores the draft
- **WHEN** the owner restores the draft and attempts to save it
- **THEN** the original base revision is used and the usual conflict protection preserves the newer saved version

### Requirement: Resolve interrupted saves

When the save outcome is unknown, the editor SHALL retain the draft and report uncertainty. The owner SHALL be able to check whether that particular attempt committed and which revision it wrote, or retry the same attempt without a second write if it already committed. A status check that cannot confirm a commit SHALL NOT report success or discard edits. Resolution SHALL NOT discard edits made after the attempted save.

#### Scenario: Confirm a save whose response was lost
- **GIVEN** a save committed, its response was lost, and another tab later saved a newer revision
- **WHEN** the owner checks or retries the original save attempt
- **THEN** the owner can identify the revision that attempt wrote, the later saved revision remains intact, and any subsequent unsaved edits remain recoverable

#### Scenario: Retry a save that did not commit
- **GIVEN** a save was interrupted before it committed and the saved revision is unchanged
- **WHEN** the owner checks the save and then retries it
- **THEN** the check reports no confirmed commit, the retry saves the original attempted edits once, and any edits made after that attempt remain unsaved

### Requirement: Fail database-dependent requests without losing drafts

When PostgreSQL is unavailable or unresponsive, a valid database-dependent API request SHALL return a retryable HTTP 503 within five seconds of receiving the complete request. An active editor SHALL preserve unsaved edits and allow the owner to retry or resolve the write after recovery. A database failure SHALL NOT be reported as a rejected credential, revision conflict, or successful save.

#### Scenario: Save while the database is unavailable
- **GIVEN** the owner has unsaved edits in an open editor and PostgreSQL stops responding
- **WHEN** the owner tries to save
- **THEN** the request fails within five seconds with a retryable response and the title and formatted draft remain intact for recovery

### Requirement: Report database readiness and recovery

The readiness endpoint SHALL return HTTP 503 within two seconds when PostgreSQL cannot answer the readiness probe. The first probe after PostgreSQL can answer successfully SHALL return HTTP 200 without an application restart.

#### Scenario: Lose and regain database connectivity
- **GIVEN** the running application reports ready
- **WHEN** PostgreSQL becomes unresponsive and later starts accepting queries again
- **THEN** the readiness response changes to HTTP 503 within the probe budget and back to HTTP 200 on a successful probe with the same running application

### Requirement: Safely retry interrupted database migrations

If a migration runner is interrupted, no uncommitted schema change or migration-history entry SHALL remain. After PostgreSQL is available, rerunning the migration SHALL apply each pending version once without reapplying committed versions, including when two runners attempt it concurrently.

#### Scenario: Retry after a runner is interrupted before commit
- **GIVEN** a migration runner has executed schema changes but has not committed its transaction
- **WHEN** that runner is interrupted and two runners retry against the same database
- **THEN** no partial schema or history from the interrupted transaction remains and the pending version appears exactly once in both the schema and migration history after the retries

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

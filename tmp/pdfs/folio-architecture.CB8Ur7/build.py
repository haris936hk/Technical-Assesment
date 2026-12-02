from math import atan2, cos, sin, pi
from pathlib import Path
from xml.sax.saxutils import escape
from reportlab.lib.colors import HexColor, white
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas
from reportlab.platypus import Paragraph

ROOT = Path.cwd()
OUT = ROOT / 'output/pdf/Folio-Architecture.pdf'
FONT_PATH = Path('/usr/share/fonts/noto')
for name, filename in [
    ('Sans', 'NotoSans-Regular.ttf'), ('Sans-Bold', 'NotoSans-Bold.ttf'),
    ('Serif', 'NotoSerif-Regular.ttf'),
]:
    pdfmetrics.registerFont(TTFont(name, str(FONT_PATH / filename)))
pdfmetrics.registerFontFamily('Sans', normal='Sans', bold='Sans-Bold',
                              italic='Sans', boldItalic='Sans-Bold')

WIDTH, HEIGHT = 612, 792
LEFT, RIGHT, BODY = 48, 564, 516
PAPER = HexColor('#FCFAFD')
INK = HexColor('#211831')
MUTED = HexColor('#51475F')
ACCENT = HexColor('#563197')
PURPLE = HexColor('#EEE7FA')
BORDER = HexColor('#DCD2E8')
GREEN = HexColor('#176348')
MINT = HexColor('#E9F4ED')
AMBER = HexColor('#744B22')
SAND = HexColor('#FAEFE0')
SLATE = HexColor('#675976')
CANVAS = Canvas(str(OUT), pagesize=(WIDTH, HEIGHT), pageCompression=1)
CANVAS.setTitle('Folio | Software Architecture')
CANVAS.setSubject('Architecture reference for the Folio modular monolith')
CANVAS.setAuthor('Folio')
CANVAS.setKeywords('Folio, architecture, modular monolith, OpenSpec, PostgreSQL, Tiptap, Fastify')
try:
    CANVAS.showOutline()
except AttributeError:
    pass

SECTIONS = [
    ('overview', 'Architecture overview'),
    ('structure', 'One application, three modules'),
    ('client', 'Browser workspace and editor'),
    ('api', 'HTTP contracts and authorization'),
    ('identity', 'Identity and session lifecycle'),
    ('storage', 'PostgreSQL data model'),
    ('writes', 'Transactions, revisions, and receipts'),
    ('flows', 'Import and sharing workflows'),
    ('recovery', 'Draft recovery and save reconciliation'),
    ('deployment', 'Build, deploy, and migrate'),
    ('availability', 'Database deadlines and readiness'),
    ('testing', 'Verification and coverage'),
    ('traceability', 'OpenSpec and source map'),
]
PARAGRAPH_LIMIT = 733
DRAWN_PARAGRAPHS = []


def line(x1, y1, x2, y2, color=BORDER, weight=0.8, dash=None):
    CANVAS.setStrokeColor(color)
    CANVAS.setLineWidth(weight)
    CANVAS.setDash(dash or [])
    CANVAS.line(x1, HEIGHT - y1, x2, HEIGHT - y2)
    CANVAS.setDash([])


def box(x, y, w, h, fill=white, stroke=BORDER, radius=8):
    CANVAS.setFillColor(fill)
    CANVAS.setStrokeColor(stroke or fill)
    CANVAS.setLineWidth(0.7)
    CANVAS.roundRect(x, HEIGHT - y - h, w, h, radius, fill=1, stroke=int(stroke is not None))


def dot(x, y, r, fill):
    CANVAS.setFillColor(fill)
    CANVAS.circle(x, HEIGHT - y, r, fill=1, stroke=0)


def txt(value, x, y, size=10, font='Sans', color=INK, align='left'):
    CANVAS.setFillColor(color)
    CANVAS.setFont(font, size)
    draw = {'left': CANVAS.drawString, 'center': CANVAS.drawCentredString,
            'right': CANVAS.drawRightString}[align]
    draw(x, HEIGHT - y, value)


def caps(value, x, y, color=ACCENT):
    obj = CANVAS.beginText(x, HEIGHT - y)
    obj.setFont('Sans-Bold', 8)
    obj.setFillColor(color)
    obj.setCharSpace(1.15)
    obj.textOut(value.upper())
    CANVAS.drawText(obj)


def p(markup, x, y, w=BODY, size=10.6, leading=None, color=INK, align=0):
    style = ParagraphStyle('folio', fontName='Sans', fontSize=size,
                           leading=leading or size * 1.42, textColor=color,
                           alignment=align, splitLongWords=False,
                           allowWidows=1, allowOrphans=1)
    block = Paragraph(markup, style)
    _, h = block.wrap(w, HEIGHT)
    if y + h > PARAGRAPH_LIMIT:
        raise ValueError(f'Page {CANVAS.getPageNumber()}, paragraph overflows: {markup[:100]} at {y+h}')
    DRAWN_PARAGRAPHS.append((CANVAS.getPageNumber(), y, y + h, markup[:90]))
    block.drawOn(CANVAS, x, HEIGHT - y - h)
    return y + h


def code(value):
    return '<font name="Courier">' + escape(value) + '</font>'


def arrow(points, color=ACCENT, dash=None, head=5):
    for a, b in zip(points, points[1:]):
        line(*a, *b, color=color, weight=1.15, dash=dash)
    x, y = points[-1]
    px, py = points[-2]
    phi = atan2(y - py, x - px)
    path = CANVAS.beginPath()
    path.moveTo(x, HEIGHT - y)
    for angle in (phi + 0.81*pi, phi - 0.81*pi):
        path.lineTo(x + head*cos(angle), HEIGHT - (y + head*sin(angle)))
    path.close()
    CANVAS.setFillColor(color)
    CANVAS.drawPath(path, fill=1, stroke=0)


def section(label, y, x=LEFT):
    txt(label, x, y, 13.2, 'Sans-Bold', INK)


def paragraph_group(items, y, x=LEFT, width=BODY, gap=8, size=10.5):
    for heading, content in items:
        y = p(f'<b>{heading}</b> {content}', x, y, width, size=size) + gap
    return y


def caption(number, content, y):
    return p(f'<b>Figure {number:02d}.</b> {content}', LEFT, y, size=8.9, color=MUTED)


def begin(number, strap, lead=None):
    name, title = SECTIONS[number-1]
    CANVAS.bookmarkPage(name)
    CANVAS.addOutlineEntry(title, name, level=0)
    CANVAS.setFillColor(PAPER)
    CANVAS.rect(0, 0, WIDTH, HEIGHT, fill=1, stroke=0)
    caps('Folio  /  Architecture reference', LEFT, 40)
    txt(f'{number:02d} / {len(SECTIONS):02d}', RIGHT, 40, 8, 'Sans-Bold', MUTED, 'right')
    line(LEFT, 52, RIGHT, 52)
    if number > 1:
        caps(strap, LEFT, 75)
        txt(title, LEFT, 111, 27.7, 'Serif')
        p(lead, LEFT, 124, size=11.2, color=MUTED)


def finish(sources=None):
    if sources:
        p(sources, LEFT, 713, size=7.5, leading=9.7, color=MUTED)
    line(LEFT, 744, RIGHT, 744)
    txt('FOLIO  /  SOFTWARE ARCHITECTURE', LEFT, 763, 7.7, 'Sans-Bold', ACCENT)
    txt('02 DEC 2026', WIDTH / 2, 763, 7.7, 'Sans', MUTED, 'center')
    txt(f'{CANVAS.getPageNumber():02d}', RIGHT, 763, 8, 'Sans-Bold', MUTED, 'right')
    CANVAS.showPage()


def node(x, y, w, h, title, detail, fill=white, tint=ACCENT):
    box(x, y, w, h, fill)
    txt(title, x + 11, y + 20, 10.6, 'Sans-Bold', tint)
    bottom = p(detail, x + 11, y + 27, w - 22, size=8.5, leading=11.2, color=MUTED)
    assert bottom <= y + h - 4, (title, y, h, bottom)


def tile(x, y, w, h, title, detail, fill=white, accent=ACCENT):
    box(x, y, w, h, fill)
    txt(title, x + 13, y + 22, 10.9, 'Sans-Bold', accent)
    bottom = p(detail, x+13, y+30, w-26, size=9.25, leading=13.1, color=INK)
    assert bottom <= y + h - 6, (title, y, h, bottom)


def table(y, widths, headers, rows, x=LEFT, size=9.5, pad=8):
    def height_of(item, w, style):
        return Paragraph(item, style).wrap(w, HEIGHT)[1]

    regular = ParagraphStyle('cell', fontName='Sans', fontSize=size, leading=size*1.38, splitLongWords=False)
    head = ParagraphStyle('head', fontName='Sans-Bold', fontSize=8.8, leading=11, splitLongWords=False)
    for i, row in enumerate([headers, *rows]):
        style = head if not i else regular
        inner = max(height_of(item, w-2*pad, style) for item, w in zip(row, widths))
        h = inner + 2*pad
        fill = PURPLE if i == 0 else white if i % 2 else PAPER
        CANVAS.setFillColor(fill)
        CANVAS.rect(x, HEIGHT-y-h, sum(widths), h, fill=1, stroke=0)
        current = x
        for w, item in zip(widths, row):
            if current > x:
                line(current, y, current, y+h, color=BORDER, weight=0.38)
            block = Paragraph(item, style)
            _, height = block.wrap(w-2*pad, HEIGHT)
            block.drawOn(CANVAS, current+pad, HEIGHT-y-pad-height)
            current += w
        line(x, y+h, x+sum(widths), y+h, weight=0.5)
        y += h
    if y > 707:
        raise ValueError(f'Page {CANVAS.getPageNumber()}, table ends at {y}')
    return y


def flow(y, tiles, h=65, x=LEFT, width=BODY, gap=21, fills=None):
    w = (width - gap * (len(tiles)-1)) / len(tiles)
    for i, (title, detail) in enumerate(tiles):
        tx = x + i * (w + gap)
        node(tx, y, w, h, title, detail, fill=fills[i] if fills else white)
        if i:
            arrow([(tx-gap, y+h/2), (tx-3, y+h/2)])


def link_page(key, x1, y1, x2, y2):
    CANVAS.linkRect('', key, (x1, HEIGHT-y2, x2, HEIGHT-y1), relative=0, thickness=0)


# 01 / Overview
begin(1, '')
box(LEFT, 73, BODY, 214, INK, stroke=None, radius=15)
# Vector linework echoes the application's document mark.
line(433, 100, 433, 257, color=SLATE, weight=0.65)
line(505, 100, 505, 257, color=SLATE, weight=0.65)
line(421, 131, 540, 131, color=SLATE, weight=0.65)
line(421, 219, 540, 219, color=SLATE, weight=0.65)
box(450, 119, 71, 117, HexColor('#312446'), HexColor('#CEB5F4'), radius=9)
line(466, 119, 466, 236, color=HexColor('#CEB5F4'), weight=1.3)
for endpoint, yy in [(507, 157), (501, 175), (507, 193)]:
    line(477, yy, endpoint, yy, color=HexColor('#CEB5F4'), weight=1.4)
caps('Engineering reference', 70, 110, HexColor('#D9C4F4'))
txt('Folio', 69, 175, 61, 'Serif', white)
txt('Software Architecture', 71, 213, 21, 'Sans', white)
txt('Modular monolith', 72, 249, 11, 'Sans-Bold', HexColor('#DCC9F7'))
p('Folio is a browser workspace for writing rich-text documents, importing plain-text drafts, and sharing saved documents with another account. One Node.js application serves the React client and Fastify API. PostgreSQL holds the durable workspace state.', LEFT, 310, size=12.2, leading=18.2)
section('Architecture at a glance', 386)
tile(LEFT, 399, 251, 70, 'Maintainability', 'Three feature modules with public entry points and static dependency checks.', PURPLE)
tile(313, 399, 251, 70, 'Data integrity', 'Revision-checked saves and transactional receipts preserve write outcomes.', MINT, GREEN)
tile(LEFT, 479, 251, 70, 'Reliability', 'Draft checkpoints, bounded database calls, and repeatable migrations.', MINT, GREEN)
tile(313, 479, 251, 70, 'Security', 'Verified sessions and server-side access rules govern every document operation.', PURPLE)
section('Contents', 581)
for index, (key, label) in enumerate(SECTIONS[1:], 2):
    col = 0 if index <= 7 else 1
    row = index-2 if col == 0 else index-8
    x = LEFT + 265*col
    y = 602 + 17.3*row
    txt(f'{index:02d}', x, y, 8.5, 'Sans-Bold', ACCENT)
    txt(label, x+22, y, 9.4)
    link_page(key, x, y-11, x+251, y+3)
finish('Reference basis  Current Folio checkout and the consolidated OpenSpec document-workspace specification.')


# 02 / Runtime and module boundaries
begin(2, 'System structure', 'The Fastify composition root connects Identity, Documents, and Import inside a single deployable application.')
node(138, 176, 336, 52, 'Browser', 'React workspace · Tiptap/ProseMirror · account and draft state', white)
arrow([(306, 228), (306, 253)])
txt('same-origin HTTP', 315, 246, 8.2, 'Sans', MUTED)
box(LEFT, 253, BODY, 257, PURPLE, radius=10)
caps('One Node.js application', LEFT+13, 270)
node(64, 282, 484, 55, 'Fastify composition root', 'Static client delivery · route registration · origin policy · error mapping', white)
for x in (136, 306, 476):
    arrow([(x, 337), (x, 359)], color=SLATE)
node(64, 359, 144, 73, 'Import', 'Multipart parsing, text validation, and conversion', white)
node(234, 359, 144, 73, 'Documents', 'Access policy, document lifecycle, and write receipts', white)
node(404, 359, 144, 73, 'Identity', 'Demo accounts, sessions, and actor resolution', white)
arrow([(208, 401), (231, 401)], color=GREEN)
arrow([(378, 401), (401, 401)], color=GREEN)
arrow([(136, 432), (136, 445), (476, 445), (476, 434)], color=GREEN, dash=[2,2])
node(64, 458, 484, 42, 'Database adapter', 'Request deadlines, pooled queries, and transaction helper', white)
for x in (306, 476):
    arrow([(x, 432), (x, 456)], color=SLATE)
# The figure's lower adapter has compact one-line detail.
arrow([(306, 510), (306, 528)])
node(138, 528, 336, 52, 'PostgreSQL 17', 'Accounts, sessions, documents, sharing grants, and receipts', MINT, GREEN)
caption(1, 'Purple connects runtime tiers. Green shows in-process feature calls. Identity supplies the verified actor to Documents and Import. Import calls the Documents create operation.', 592)
paragraph_group([
    ('Composition.', 'The app injects Identity’s actor resolver into Documents and Import, and the shared document-creation operation into Import. Import also uses the Documents attempt-ID parser through its public entry point.'),
    ('Dependency checks.', 'Dependency Cruiser rejects unresolved imports, cycles, client/server cross-imports, and imports into private feature files. Shared contracts and the editor schema sit outside both layers.'),
], 630, gap=5, size=9.6)
finish('Sources  src/server/app.ts · src/server/modules/*/index.ts · src/server/db/deadline.ts · dependency-cruiser.cjs')


# 03 / Browser
begin(3, 'Frontend architecture', 'The React shell verifies the active account, then renders the library and either a welcome view, owner editor, or shared reader.')
flow(179, [
    ('Startup check', 'GET session and verify the current context.'),
    ('Account library', 'Load Owned and Shared with me summaries.'),
    ('Document view', 'Use server-provided access to choose editor or reader.'),
], h=72, fills=[PURPLE, white, MINT])
caption(2, 'Workspace state is selected from the verified API response. A document’s access field drives which controls the browser renders.', 263)
section('Client structure', 314)
table(327, [145,371], ['Source', 'Responsibility'], [
    [code('main.tsx') + ' / ' + code('workspace.tsx'), 'Mount the React app. Coordinate selection, account switching, lists, file import, editing, save status, and sharing.'],
    [code('workspace-api.ts'), 'Typed fetch and problem responses, cancellation, session and library loading, and the remembered shared document.'],
    [code('recovery.ts'), 'Track dirty drafts and pending save snapshots with in-memory, session, and IndexedDB checkpoints.'],
    [code('style.css') + ' / ' + code('workspace-art.tsx'), 'Responsive grid and wrapping controls, locally bundled DM Sans and Instrument Serif, a welcome image, SVG symbols, and light, dark, and forced-color styles.'],
], size=9.4, pad=7)
section('The editor and the reader share a content model', 516)
paragraph_group([
    ('Rich text.', 'The editor, reader, and API use one Tiptap schema. The toolbar offers bold, italic, underline, heading, bulleted list, and numbered list. The schema accepts heading levels 1–3 and the toolbar toggles level 1.'),
    ('Accessible controls.', 'A skip link reaches the workspace. A named toolbar has one Tab stop, native focus-group support with a roving fallback, wrapped Left/Right navigation, Home/End, and named icon buttons.'),
    ('Clear states.', 'The current document has a marker and <b>aria-current</b>. Formatting uses <b>aria-pressed</b>. Text and live status cues identify access, save, and recovery. Layout reflows at 320 CSS pixels, including long titles and filenames.'),
    ('Rendering.', 'The owner edits a labeled title and body, saves explicitly, and manages grants. The reader renders the latest fetched saved version. Decoration uses hidden SVG symbols and a local WebP asset with empty alt text.'),
], 531, gap=6, size=10)
finish('Sources  src/client/ · src/editor.ts · src/contracts.ts · OpenSpec presentation requirements')


# 04 / API
begin(4, 'Server boundary', 'Fastify uses shared response contracts and enforces origin, session context, and document access at the API boundary.')
api_bottom = table(169, [231, 75, 210], ['Route', 'Success', 'Purpose and access'], [
    [code('GET /api/session'), '200', 'Read the active account, context ID, and eligible demo accounts.'],
    [code('POST /api/session'), '200', 'Select a demo account and rotate the cookie and session context.'],
    [code('GET /api/documents'), '200', 'List the verified actor’s owned and shared document summaries.'],
    [code('POST /api/documents'), '201', 'Create an owned blank document using an attempt ID.'],
    [code('GET /api/documents/:id'), '200', 'Read the saved version as the owner or a granted reader.'],
    [code('PUT /api/documents/:id'), '200', 'Save title and editor JSON as owner, with a base revision and attempt ID.'],
    [code('GET /api/documents/:id/') + '<br/>' + code('save-attempts/:attemptId'), '200', 'Owner-only receipt lookup returns the committed and current revisions.'],
    [code('POST /api/documents/:id/grants'), '204', 'Grant access to another account as owner.'],
    [code('POST /api/import'), '201', 'Turn one multipart text file into an owned editable document.'],
    [code('GET /ready'), '200', 'Probe PostgreSQL. A probe without a database response returns 503.'],
], size=9.0, pad=6)
section('Document access matrix', api_bottom + 22)
policy_bottom = table(api_bottom + 33, [161, 100, 121, 134], ['Action', 'Owner', 'Granted reader', 'Ungranted actor'], [
    ['List or open this document', 'Owned', 'Shared with me', 'Outside their library'],
    ['Save, grant, or check a save', 'Allowed', '403', '404'],
    ['Receive grant entries', 'Allowed', 'Empty field', 'Outside their library'],
], size=8.8, pad=6)
p('Mutations require the configured <b>Origin</b>. Protected routes require the session cookie and ' +
  code('x-workspace-context') + '. Create, import, and save accept a UUID in ' + code('idempotency-key') +
  '. The API uses <b>Cache-Control: no-store</b> and an error envelope with a code and message. An absent session receives 401. A private document and an unknown ID use the same 404 response.', LEFT, policy_bottom+13, size=9.4)
finish('Sources  src/contracts.ts · src/server/app.ts · src/server/errors.ts · src/server/modules/')

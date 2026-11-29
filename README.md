# QuickExpand — Text Expander Chrome Extension

A Manifest V3 Chrome extension that watches for shortcut triggers typed in standard inputs (``, ``) and rich `contenteditable` editors across websites, replacing them with formatted snippets, dynamic variables, and inline fill-in-the-blank prompts.

## Files Included

Place these 5 extension files in a single folder (for example, `quickexpand/`):

- `manifest.json` — Manifest V3 configuration (toolbar click opens Options; `Alt+Shift+E` opens the Command Palette)
- `background.js` — Seeds starter snippets on install, opens the Options workspace when clicking the toolbar icon, routes the Command Palette shortcut, and keeps the toolbar `OFF` badge in sync
  - Also owns **sync**: shortcuts are stored in `chrome.storage.local` (read by every page) and mirrored to `chrome.storage.sync` as one item per shortcut (`s:<id>`, deflate-compressed when large), so they sync between Chrome browsers on the same Google account. Shortcuts too large to sync, or added once sync storage is full, stay on that device and are flagged in Settings → Sync & backup.
- `content.js` — Listens for triggers across web pages and iframes, enforces per-site pause rules, resolves variables/nested snippets, renders the inline fill-in-the-blank prompt modal & split-pane Command Palette in isolated Shadow DOM, and handles Instant Undo
- `options.html` & `options.js` — Full snippet workspace with visual WYSIWYG editor, inline variable pills, bottom-docked formatting toolbar, folder sidebar, settings & site blocklist, JSON import/export, and an interactive Test Sandbox

## Installation (Chrome / Edge / Brave)

1. Put `manifest.json`, `background.js`, `content.js`, `options.html`, and `options.js` into one folder.
2. Open `chrome://extensions` in your browser.
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select that folder.
5. Pin **QuickExpand** to your Chrome toolbar and click the icon anytime to open the full snippet manager, or press `Alt+Shift+E` on any page to launch the Command Palette.

## Visual WYSIWYG Editor & Bottom Toolbar

The Shortcuts workspace uses a clean visual editor with a **Visual / Source** toggle:

- **Visual Mode** renders bold, italic, underline, bullet lists, numbered lists, clickable links, and interactive color-coded pills right inside the editor. Click any input field pill to edit its label, fallback value, options, or sync behavior.
- **Source Mode** reveals the underlying plain template syntax if you prefer editing raw tags directly.
- **Bottom-Docked Toolbar**:
  - **B** / **I** / **U** — Bold (`**text**`), Italic (`*text*`), Underline (`__text__`) with `Ctrl/Cmd+B`, `Ctrl/Cmd+I`, and `Ctrl/Cmd+U` shortcuts
  - **• List** / **1. List** — Bullet lists (`- item`) and numbered lists (`1. item`)
  - **🔗 Link** — Insert a clickable static link (`[Text](URL)`) or switch to a dynamic link prompt (`{{link}}`)
  - **+ Input Field** — Interactive builder for Short Text, Name, Multi-line Box, Choice Dropdown, Optional Toggle Block, and Dynamic Link pills
  - **+ More ▾** — Quick-insert popover for Date & Time variables, `{{clipboard}}`, `{{cursor}}`, and **Nest Snippet** (grouped by folder)
- **Description Field** — Optional short description per shortcut shown in the sidebar and searchable from the Command Palette.

## Inline Fill-in-the-Blank Prompt Modal (Mad Libs Style)

When a snippet contains interactive fields, QuickExpand opens an inline prompt modal showing your actual snippet text with live editable blanks embedded directly in the sentence:

- **Short Text / Name**: `{{fill:Label|fallback}}` or `{{name|fallback}}` — compact auto-sizing inline inputs with the field name as placeholder text
- **Linked / Synced Duplicate Fields**: Add `=` before a field (`{{=fill:Name|there}}` or `{{=name|there}}`, or check **Sync duplicate fields** in the builder) — duplicate occurrences display a dashed border with a `⇄` indicator and stay live-synced as you type in any one of them
- **Multi-line Box**: `{{note:Label|fallback}}` — embedded multi-line textarea
- **Choice Dropdown**: `{{choice:Label|Option 1|Option 2|Option 3}}` — inline `<select>` menu
- **Toggle Block**: `{{toggle:Label|Optional text}}` or `{{toggle*:Label|Checked by default}}` — inline checkbox chip to include or strike through optional lines/paragraphs
- **Date Picker**: `{{pickdate:Label}}` or `{{pickdate:Label|next-fri}}` — inline calendar picker; the date you pick is inserted in your Date Format setting. The optional rule after `|` sets which date is pre-selected
- **Dynamic Link**: `{{link}}` or `{{link:Label}}` — inline Link Text + URL inputs that expand into clickable `<a>` links in rich editors or `Text (URL)` in plain-text fields

Press **Enter** (or **Ctrl/Cmd+Enter** inside a multi-line box) to insert, or **Esc** to cancel.

## Supported Dynamic Variables

| Variable | Output Example |
|---|---|
| `{{date}}` | Formatted date using your Date Format setting |
| `{{iso_date}}` | `2026-11-29` |
| `{{date+7d}}` / `{{date-2w}}` / `{{date+1m}}` / `{{date+1y}}` | Relative offset date (`d`, `w`, `m`, `y`). Month and year offsets clamp to the end of the month (31 Jan + 1 month = 28 Feb) |
| `{{time}}` | Formatted time using your 12h/24h setting |
| `{{time_12}}` / `{{time_24}}` | Explicit 12-hour or 24-hour time |
| `{{datetime}}` | Current date and time |
| `{{day}}` / `{{month}}` / `{{year}}` | Weekday name, month name, or 4-digit year |
| `{{daynum}}` | Day of the month (`29`) |
| `{{day@next-fri}}` / `{{month@+1m}}` / `{{date@+3bd}}` | Relative dates: any of `date`, `iso_date`, `day`, `daynum`, `month`, `year`, `datetime`, then `@` and a rule — `today`, `tomorrow`, `yesterday`, `next-mon`…`next-sun` (always the next one, never today), or `+N`/`-N` with `d` days, `bd` business days, `w` weeks, `m` months, `y` years. Worked out fresh every time the shortcut expands |
| `{{timestamp}}` | Unix timestamp in seconds |
| `{{url}}` / `{{title}}` | Current page URL or document title |
| `{{clipboard}}` | Pastes current text from your clipboard |
| `{{cursor}}` | Places the caret at this position after expansion |

## Split-Pane Command Palette & Instant Undo

- **Command Palette (`Alt+Shift+E`)**: Press `Alt+Shift+E` on any page (or in the Test Sandbox) to open a two-pane launcher — fuzzy search by label, trigger, description, folder, or body on the left while inspecting a live rich-formatted preview (with colored pills) on the right. Press **↑/↓** and **Enter** to expand at your cursor, or copy to clipboard if no text field is focused.
- **Instant Undo on Backspace**: Press **Backspace** immediately after an expansion (within 10 seconds) to revert the expanded text back to your typed trigger.
- **Per-Site Blocklist**: Pause automatic expansion on specific domains (and their subdomains) under **Settings → Disabled Sites**, while keeping manual Command Palette insertion available.

## Nested Snippets & Folders

Organize shortcuts into collapsible folders in the sidebar and embed any saved snippet inside another using `{{snippet:/trigger}}` (via **+ More → Nest Snippet**). Multi-level nesting, variables, links, and interactive prompts expand together, cycle detection prevents infinite loops, and renaming a shortcut automatically updates nested references.
</code>
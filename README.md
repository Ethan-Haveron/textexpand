# QuickExpand — Text Expander for Chrome

Type a short trigger like `/sig` and QuickExpand replaces it with full text, anywhere you type. Shortcuts can include fill-in fields, dates worked out for you, and other shortcuts. A command palette (`Alt+Shift+E`) lets you search and insert any shortcut without remembering its trigger.

Built on Manifest V3. It works in normal text boxes and rich editors like Gmail and Google Docs, including inside iframes.

## Install for development

1. Clone this repo.
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and select the repo folder (the one with `manifest.json`).
4. Pin QuickExpand to the toolbar. Click the icon to manage your shortcuts.

After pulling changes, click **↻ reload** on the QuickExpand card, then refresh any open tabs so they get the new `content.js`. Don't remove and re-add the extension, because that deletes your saved shortcuts.

## Files

| File | What it does |
|---|---|
| `manifest.json` | Permissions (`storage`, `clipboardRead`), the content script, the Options page and the `Alt+Shift+E` command |
| `background.js` | Adds the starter shortcuts on install, opens Options from the toolbar icon, routes the palette shortcut, shows the `OFF` badge, and runs sync (see below) |
| `content.js` | Runs on every page: detects triggers, fills in variables and nested shortcuts, shows the fill-in pop-up and the command palette (both in Shadow DOM), handles instant undo and paused sites |
| `options.html` / `options.js` | The shortcut editor, Sandbox and Settings |

## The editor

- **Shortcut list** on the left, grouped into folders you can collapse, with search.
- **Name, trigger, description and folder** at the top, then the content editor with a **Visual / Source** switch. Visual shows fields as pills you can click to edit; Source shows the raw template.
- **Toolbar:** bold, italic, link, numbered list, bullet list, clear formatting.
- **Insert panel** on the right:
  - **Fill-in fields:** Text field, Long text, Multiple choice, Optional block, Link prompt
  - **Date & time:** Date picker, Date (choose what to show and which day), Time
  - **Other:** Clipboard contents, Cursor position
  - **Another shortcut:** insert one of your saved shortcuts
- `Ctrl/Cmd+S` saves. The **Active** switch turns a single shortcut on or off.

**Sandbox** lets you try shortcuts in a plain and a rich text box before using them on real sites. **Settings** covers trigger behaviour, date and time formats, paused websites, and sync & backup (import/export).

## Fill-in fields

When a shortcut has fields, a pop-up shows the text with the blanks in place. Press `Enter` to insert (`Ctrl/Cmd+Enter` inside a long text box) or `Esc` to cancel.

| Field | Syntax |
|---|---|
| Text field | `{{fill:Label|default}}` |
| Long text | `{{note:Label|default}}` |
| Multiple choice | `{{choice:Label|Option 1|Option 2}}` |
| Optional block | `{{toggle:Label|Text}}` (off by default) or `{{toggle*:Label|Text}}` (on) |
| Date picker | `{{pickdate:Label}}` or `{{pickdate:Label|next-fri}}` to set the starting date |
| Link prompt | `{{link}}` or `{{link:Label}}` |

Put `=` in front of a field (`{{=fill:Name|there}}`) to keep every copy with the same label in sync. Synced fields show a dashed border.

## Variables

| Variable | Output |
|---|---|
| `{{date}}` | Today, in your Date Format setting |
| `{{iso_date}}` | `2026-11-29` |
| `{{time}}` | Now, in your 12h/24h setting (`{{time_12}}` / `{{time_24}}` to force one) |
| `{{datetime}}` | Date and time |
| `{{day}}` / `{{daynum}}` / `{{month}}` / `{{year}}` | `Sunday` / `29` / `November` / `2026` |
| `{{timestamp}}` | Unix timestamp in seconds |
| `{{url}}` / `{{title}}` | The current page's URL or title |
| `{{clipboard}}` | Your clipboard text |
| `{{cursor}}` | Where the caret goes after expanding |
| `{{snippet:/trigger}}` | The full text of another shortcut |

### Choosing which day

Add `@` and a rule to any date variable (`date`, `iso_date`, `day`, `daynum`, `month`, `year`, `datetime`):

- `today`, `tomorrow`, `yesterday`
- `next-mon` … `next-sun`: always the next one, never today
- `+N` or `-N` with `d` days, `bd` business days, `w` weeks, `m` months or `y` years

Examples: `{{day@next-fri}}` → `Friday`, `{{date@+3bd}}`, `{{month@+1m}}` → `December`. The date is worked out again each time the shortcut expands. Adding months stops at the end of the month, so 31 Jan + 1 month gives 28 Feb. The older form `{{date+7d}}` still works.

## Command palette

Press `Alt+Shift+E` on any page (you can change the key at `chrome://extensions/shortcuts`). Search by name, trigger, description, folder or content, use `↑`/`↓` to move and `Enter` to insert. If no text box is focused, it copies the shortcut to your clipboard instead. If nothing matches, **Create shortcut** opens the editor with your search as the name.

## Other behaviour

- **Instant undo:** press `Backspace` within 10 seconds of an expansion to get your trigger back. Can be turned off in Settings.
- **Paused websites:** stop triggers from expanding on chosen sites (and their subdomains). The command palette still works there.
- **Nesting:** shortcuts can include other shortcuts up to 10 levels deep. Loops are detected, and renaming a trigger updates the shortcuts that use it.

## Storage and sync

Shortcuts are stored in `chrome.storage.local`, which every page reads from. `background.js` copies them to `chrome.storage.sync` as one item per shortcut (`s:<id>`, compressed when large), so they sync between Chrome browsers signed in to the same Google account with sync turned on.

Chrome limits sync to 8 KB per item and 100 KB in total. A shortcut that's too large to sync, or added once sync is full, still saves on that device and is listed in **Settings → Sync & backup**, which also shows how much sync space is used. Export/Import works as a manual backup or for moving shortcuts between accounts.

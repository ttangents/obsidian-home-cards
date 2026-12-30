# The Home Cards guide

This guide walks through everything Home Cards can do, from the sections on a page to the commands and links that open them. New here? The [README](../README.md) gets you started in five steps.

## Pages, sections and cards

A page is a list of sections, and each section is a set of cards. You decide where a section's cards come from, which notes it keeps, and how many cards it shows. The home page is one page. You can make as many others as you like.

### Where cards come from

Each section has a source:

- recently opened, created or modified notes;
- notes with a property, optionally with a set value, or notes with a tag;
- the most linked and the least linked notes;
- Pinned, Today, Continue working, Related to recent work and Rediscover, described below.

### Narrow it down

Filters keep notes with certain tags, properties or folders. In the Folders filter, a pattern that starts with ! leaves those folders out: "!archive" hides every folder named archive, and "/Projects, !/Projects/Done" keeps Projects without its Done folder. Conditions read a property's value, or a note's file name, folder, creation date or modification date, such as "due is today", "due is before today", "due is in the next 7 days", "rating is at least 4" or "modified is older than 90 days". Text has three more tests: starts with, contains and ends with, so "file name starts with 2026-" gathers dated journal notes and "file name starts with 12." gathers one Johnny Decimal category. A note has to meet every condition to appear.

By default, a note shows up only in the first section that claims it, so your page never repeats itself. The order of your sections decides which one wins. You can turn this off in Settings → Home Cards → General.

### Today

Choose **Today** as a section’s source to see overdue and due-today notes, recent work, notes created today or yesterday, and one older note to rediscover. Each note appears once in Today, with the reason that put it there.

Today looks at the `due` property by default. Set **Due date property** in the section editor to use a different property. To give Today first pick when **One section per note** is on, move it above the other sections that might show the same notes.

### Continue working

Continue working gathers the notes from your latest work session on this device: the ones you opened, then the ones you edited, then the session before. Home Cards counts notes you open less than 45 minutes apart as one session. Each card says how it belongs, such as "Opened 43 minutes ago".

### Related to recent work

This section finds notes linked to what you opened most recently, or sharing links or tags with it. Each card names its strongest connection, such as "Linked from AWS notes" or "3 shared links with Vendor scorecard".

### Rediscover

Rediscover brings back notes you may have lost track of. Choose one of six rules, and each card tells you which one picked it:

- Forgotten notes: untouched for months, in a fresh order each day.
- Forgotten gems: untouched, but other notes still link to them.
- Unfinished thoughts: short and barely linked.
- On this day: created or last edited in this week of an earlier year.
- Sleeping hubs: plenty of links, long untouched.
- Old friends: notes you opened often, but not lately.

You decide how long a note sits untouched before Rediscover offers it, in Settings → Home Cards → General.

### What a card shows

Choose a **Card design** in the section editor. The preview uses a note from your vault. Under **Cards → Default card design**, choose the design and summary length a new section starts with.

- **Summary** puts the title and text first, with an optional small picture.
- **Cover** puts the picture above the title and details.
- **Poster** puts the title and one detail over the picture. The reason a card appears takes priority when the section supplies one. **Caption style** sets how the words sit on the picture: **Frosted**, a bar in your theme's colors, or **Dark fade**, light text over a gradual darkening. Bases offer the same choice.
- **Row** shows the title and a reason or date in a compact line.

Open **Details** to choose a picture source and fit, a property to show under the title, the properties to show on the card, and the number of summary lines. The options depend on the design. The summary comes from your summary property or the note's opening sentence.

**Automatic** looks for a vault image in the configured properties, in order (`cover`, `image`, `banner` by default). It can follow a link to one note to find its picture. If the properties supply none, it looks for a note embed marked `cover`, then the first eligible embed. An embed with an explicit width of 120 pixels or less is eligible when marked `cover`. **Properties only** stops after the properties, and **No picture** hides the picture area. A missing picture can use the note's icon or initial.

In the section editor, choose a **Layout** from the options for that design. **Grid** lines cards up in rows. With **Staggered columns**, Cover and Poster cards keep their different heights. For Cover and Poster in Grid or Staggered columns, **Cards without a picture** chooses what a note with no picture of its own shows: **Show a stand-in**, a picture from your stand-in folder (without one, a Cover card shows the note's icon or initial, and a Poster card shows text), or **Show no picture**, which leaves the card as text. In Grid, a text-only card is as tall as the others in its row. **Shelf** arranges Summary or Cover cards in one row you can scroll sideways. A new Continue working section starts with Summary and Shelf.

The page header switches between **Overview**, which uses each section's design and layout, and **List**, which shows every section as rows. In a base, select **Home cards** and choose a design from the view settings. The base's **Properties** menu controls which values appear.

## Working from a page

### Create and move notes

When a section states exact values, its heading offers a + button that creates a note with them. That works for a property with a value ("type is Book"), a single tag, a single folder, or a condition such as "status is waiting".

Drag a card onto such a section, or choose "Move to" in the card's menu, and Home Cards gives the note those values. So a project board needs only three sections: Active, Waiting and Done. The section shows the change before you drop, and Home Cards makes it through Obsidian's own property editing.

List properties get special care. Say a note belongs to several projects. Drag its card from a section that sets no project into a project section, and the note keeps its other projects and gains the new one. Move it between two project sections, and Home Cards swaps one project for the other.

"Set a property…" in a card's menu sets any property you like.

### Pins and snooze

Pin a note to Home from its card's menu, from any note menu in Obsidian, or from the command palette. A Pinned section lists your pins, always comes first on its page, and stays hidden until you pin something.

Snooze a card for a week or a month, or tell Rediscover to pass a note over. Home Cards keeps all these marks in its own settings, so your notes stay exactly as they are.

### Keyboard

| Key | What it does |
|---|---|
| / | Filters the cards on the page |
| Enter, in the filter | Searches the whole vault when no card on the page matches |
| j and k, or the arrow keys | Move between cards |
| Enter | Opens a card. Add Cmd or Ctrl to open it in a new tab |
| Space | Previews a card |
| p | Pins or unpins a card |

### Menus and actions

- Right-click a card for Obsidian's file menu plus Home Cards' own actions.
- Hold Cmd or Ctrl over a card to preview it, through the Page Preview core plugin. A middle click opens it in a new tab.
- The box at the top filters the cards on the page. Once you type, a line under it reads **Search the vault for** your words, and opens Obsidian's Search pane with them. When no card on the page matches, the line lights up and Enter does the same.
- In the header, New note creates a note wherever Obsidian's settings put new notes. Rediscover opens a random note you haven't changed in months. Pages opens the page picker, so you can jump to any other page.
- The quick settings button opens what shapes the page in front of you: the home page's sections on the home page, the page's settings on a named, folder, tag or property page, and the Pictures look on any page that shows Pictures. A note's page has none, because its sections come from the note's links.
- On a phone, Pages, New note, Rediscover, Background and Recompose sit under the More button.
- Click a section's heading to fold it, and the page remembers. "See more" under a section shows another section's worth of matches, up to three times. "Show fewer" puts them back.

## More pages

### A page for a folder, a tag or a property

A page can show the notes of one folder, one tag or one property, or of the whole vault. It can use the home page's sections or have sections of its own. Make one with "Create a page" or in Settings → Home Cards → Pages.

Each page opens in its own tab. Open it from the Pages button in any page's header, from "Open a page", from a command named after it (give it a hotkey in Obsidian's Hotkeys settings), or from a link such as `obsidian://home-cards?page=Reading`.

Every folder already has a page, with no setup at all. Right-click the folder and choose "Open Home Cards page". A page about a folder follows the folder when you rename or move it. On a tag or property page, New note starts the note with that tag or property, so it lands right on the page.

If a folder page and a page you named share a name, the folder page's title gains "(folder)", so you can tell them apart.

![The same People page in dark mode](people-dark.webp)

### A page for each note

Right-click a note and choose "Open Home Cards page", or run "Open page for current note". You get cards for everything the note links to and everything that links to it. Click the page's title to open the note itself.

![The page for the note Mary Shelley: its links, its backlinks and, with Relate, notes similar in meaning](note-page.webp)

### Pictures

Every page's header has a **Notes** and **Pictures** switch. Pictures shows the pictures the page's notes use, as image properties or embedded images, wherever the files are stored. The home page shows every picture in the vault. A folder's page also shows the pictures stored in that folder. A note's page shows the note's own pictures, then those of the notes it links to. Each card says which notes use the picture, and its menu opens them. Click a card to open the picture. One design and layout serves every Pictures page. Change it under **Cards → Pictures look** in settings, or from the quick settings button on any page that shows Pictures, except a note's page.

A base filtered to image files, such as `file.ext == "png"`, shows them as picture cards in the same way.

### Home cards in Bases

Any base can show its results as Home cards, with one section per group. Choose Cover or Poster in the view options to use Staggered columns. With Cover or Poster, in Grid or Staggered columns, **Cards without a picture** can show a stand-in or no picture. A base can use any filter Bases offers, and because a base is a file in your vault, you can link to it, embed it and sync it like any note.

![A base of books grouped by reading status, shown as Home cards](bases.webp)

## Appearance

- Card surfaces: Flat, Elevated or Frosted, in Settings → Home Cards → Appearance.
- Background patterns: thirteen tiled patterns, each with a light and a dark version that follows your theme. Pick one in settings, or from the swatch button in the header, which shows it as you click.
- Your own backgrounds: add a PNG, JPEG, WebP or GIF in Settings → Home Cards → Your backgrounds, as a repeating pattern or a single picture. A fade sets how much of your theme's background covers it. Home Cards keeps a resized copy in its own plugin folder, so your note folders gain no new files. You can keep up to forty. An image can be for light mode, dark mode or both: Home Cards offers one for a single mode only while Obsidian is in that mode. Give a light image its dark version, or the other way round, under **Edit background → Dark mode version**, and the page switches between the two as Obsidian changes mode. With no version for the current mode, the page shows your theme's plain background.
- A greeting: about 180 greetings that follow your local time of day and the day of the week, plus holiday greetings if you turn them on. A few are in other languages, always in Latin script.

For CSS snippets, themes and Style Settings, see [Styling Home Cards](STYLING.md).

## Plays well with others

### Relate

[Relate](https://community.obsidian.md/plugins/relate), my plugin for two-way links between notes, opens up some extra tricks while it runs:

- A section can list the results of a Relate search, such as `notes of Q3 Plan this week`. Each card says why it is there, down to the chain of links that connects it.
- A note's page gives each of the note's relationships a section of its own, then lists the links no relationship covers, then the notes closest in meaning.
- Related to recent work names the relationship behind each card, such as "Q3 Plan's notes", and adds notes close in meaning to what you opened.
- Rediscover gains Similar but unlinked: notes close in meaning to the ones you opened most recently, with no link between them, that you haven't opened lately.

If you turn Relate off, a section that uses it keeps its settings and tells you it needs Relate. The rest of the page works as before.

### Pagewise

Pagewise, my plugin that shows notes as pages, gets two extras when both plugins run:

- Its toolbar gains "Open Home Cards page", which opens the page of the note you are reading, in either view mode.
- Its Background button offers Home Cards' patterns and the images you added in Home Cards, painted a little fainter around its pages.

Turn either plugin off, and these extras step aside while both plugins keep working as usual.

### Typify

With the [Typify](https://community.obsidian.md/plugins/typify) plugin, set **Cards → Default card design → Picture stand-in** to **Icon from Typify**. The note type supplies the icon when a card has no picture. Home Cards reads Typify's settings file only while this option is on. Without Typify, the glyph falls back to each note's initial.

To give notes without a picture one of your own instead, set **Picture stand-in** to **Picture from a folder** and choose a folder of images under **Stand-in pictures**. Each note without a picture shows one of them, always the same one for the same note. A note's own pictures always come first. The images are yours and stay in your vault; Home Cards ships none.

## Settings

You can find every setting with Obsidian's settings search.

- General: whether the home page opens at startup, the layout it opens in, whether a note may appear in more than one section, and how long a note sits untouched before Rediscover offers it. This is also where you clear snoozes and passed-over notes, turn update announcements on or off, and open What's new.
- Sections: your sections, in page order. Drag a row to move it, flip its toggle to show or hide it, and press its pencil to edit its source, card count, filters, conditions, sort order and card design. The copy button next to the pencil adds a duplicate of the section below it.
- Pages: the pages you made. Each row opens its page, or edits its name, what it is about, and whether it has sections of its own. Every folder has a page already, and a folder gets a row here only after you customize its page.
- Cards: the default design for new sections, common card details and the properties Home Cards checks for pictures. Web images starts off. Turn it on to use HTTPS pictures when no vault picture loads.
- Card text: the summary property, and the opening phrases and title prefixes Home Cards skips when it picks a card's first sentence.
- Appearance: minimum card width, card surface and background pattern.
- Your backgrounds: the images you added, each with a name and a fade. Deleting a row deletes its stored copy too.
- Header: the greeting and your name, holiday greetings, and the note count.

After an update, a line at the top of the home page names the new version and opens its release notes. Close it, or read the notes, and it goes away on every device that syncs your settings. What's new, under General, shows recent release notes at any time, and "Announce updates" turns the line off.

![The Home Cards settings tab](settings.webp)

### If Home Cards asks you to review settings

Update Home Cards on every device that syncs its settings. A device running this version keeps a private copy of the settings it has used. If older settings arrive or another device’s settings conflict with an interrupted save, it keeps showing this device’s pages and pins and offers **Review settings** in the notice. Compare the changes, copy either version as JSON if you want a backup, and choose which version to keep. Your choice saves to the synced settings file.

If an interrupted save leaves the synced file unreadable, Home Cards preserves it. When both copies are available, **Review settings** lets you export them. Restore the synced file from a backup or sync history before making changes again.

## Commands

| Command | What it does |
|---|---|
| Home Cards: Open | Shows the home page, in a new tab if needed |
| Home Cards: Recompose | Redraws every open home page and Home cards view |
| Home Cards: Open page for current folder | Opens the page for the folder of the note you are reading |
| Home Cards: Open page for a folder | Lists your folders and opens the one you pick |
| Home Cards: Open page for current note | Opens the note's page of links and backlinks |
| Home Cards: Open a page | Lists the home page and your pages, and opens the one you pick |
| Home Cards: Create a page | Opens the page editor, then your new page |
| Home Cards: Open [name] page | One for each page you made, ready for a hotkey |
| Home Cards: Pin or unpin the current note | Pins the note you are reading to Home, or unpins it |
| Home Cards: Show what's new | Opens the release notes |
| Home Cards: Review settings | Compares saved copies when settings recovery is waiting |

## Links from anywhere

Open Home Cards from a note, a Shortcut or a launcher with these links:

| Link | Opens |
|---|---|
| `obsidian://home-cards` | The home page |
| `obsidian://home-cards?page=Reading` | The page named Reading |
| `obsidian://home-cards?folder=Projects/Clients` | The page for a folder |
| `obsidian://home-cards?note=Atlas` | The page for a note |

If a link names a page, folder or note that doesn't exist, Home Cards shows a short notice and does nothing else.

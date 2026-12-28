# Diffs and workspace files

Inspect changes, browse or edit workspace files, and send line-specific feedback directly to your agent without leaving the thread.

## Diff pane

Open the Diff pane in the right panel (web and desktop) and choose a source from the source picker:

- **Turn changes**: Files edited, committed, or conflict-resolved by a specific turn (excludes unrelated files brought in by `git pull`/`merge`/`rebase`).
- **Uncommitted**: Current working-tree changes.
- **Changes**: Full branch comparison against your base branch.
- **Commits**: Inspect up to the newest 100 local commits individually.

In [multi-repo projects](./multi-repo-projects.md), use the repository picker beside the source picker to filter by repository.

- **Find in diff**: Click into a diff and press `mod+f` to search across all loaded files (automatically unfolds matching files; `Enter` / `Shift+Enter` navigates matches).

## Workspace files

Open files from agent file links, the file picker, or the Diff pane to read or edit them (editing over a remote connection requires `filesystem:write`).

On web and desktop, a file link in the chat opens in a dialog, so the right panel keeps what it was showing. **Open in panel** moves the file beside the conversation, and folder links always open there. To open files in the panel every time, change **Settings → Chat → Open file links in**.

- Supports syntax-highlighted code/JSON, rendered and raw views for Markdown, HTML, CSV, and TSV, PDF previews, and ZIP browsing. Large files open automatically when the app and environment run on the same machine. If a remote file exceeds the preview download limit, select **Load anyway**.
- Files outside the workspace open read-only.
- Edits save on their own. If an agent changes the same file while you edit it, T3 Code keeps both texts and asks which one to use.

## File graph

<!-- [Atlas] A35 : graphe des fichiers. -->

See how far a project goes and edit its instructions. Choose **Graph** at the top of the sidebar to show it in place of the current thread, or the graph button at the top right to open it beside your threads. The folder of your last thread is in the center, with its files and subfolders around it. The graph starts with notes (`.md`) only.

- **Folders**: Double-click one to put it in the center, or double-click the center to go up one folder. Click one to list its files in the side panel. You can go up to `00 - Second Brain` or, elsewhere, to the project's folder. Point at the project name at the top left for the list of projects.
- **Files**: Click to view or edit one in the graph's side panel. Edits save to the real file, and the panel stays open while you work in a thread beside it or change the folder in the center. Two lines across the graph cross at the open file; the rest of the graph stays dimmed. Click an empty spot to deselect it. The arrows at the top of the panel go back and forward through what you opened.
- **Filters**: The bar at the bottom holds every setting. Its filter menu turns on families: Notes, Documents, Design (files you work on in a creative app), Assets (images, video, sound, fonts), Code, Data, System, and Other. Under them, Notes divides into Instructions, Skills, Memory, and Tracking, and files that usually hold keys, like `.env`, are apart as Secrets. Each family has its color, on its files and on its extensions in **Extensions**. Types with no file here stay out of the menu, and **All files** counts everything in the folder, including what the filters hide. Files are sorted by name and location, not by content. `Ctrl`+click (`Cmd`+click on macOS) a filter to show only that one, and again to bring the others back.
- **Display**: **Depth** sets how many levels are open, up to the deepest file shown, and **Group above** how many items a folder can hold before its files are grouped in a **+N** bubble. Switch one off to remove its limit. Switch **Show folders** off to keep only the lines between files: a folder comes back when you point at one of its files, or when **Depth** keeps it closed.
- **Style**: The palette in the bar draws the same files another way. **Crown** shows where most files are, **Constellation** how folders branch, **Orbits** which folders have instructions (in red), and **Link circle** how notes link to each other. Clicks, filters, and zoom work the same. Choose **By folder** or **By link** to leave a style.
- **Temp and Repos**: `99 - Temp` folders and code repositories are hidden until you turn them on. Settings, zoom, and position belong to the graph: they stay the same from folder to folder.
- **Links**: Choose **By link** to arrange the files by their links instead of their folders, around the folder's `CLAUDE.md`. Every note is there, including those nothing links to, plus the files, scripts, and Notion pages the notes mention. Point at a file from another folder to see its full path; you can edit it if it is under the folder you can go up to. Links are followed on into notes outside the second brain, such as Claude's memory, but not into another project's. Only `[[path]]` and `[text](path)` count as links; a path between backticks does not. In **By folder**, **Show links** draws the links without moving anything.
- **Direction**: An arrow goes from the note to what it mentions, and has two heads when both mention each other. **Links** keeps everything you reach from the folder's `CLAUDE.md` by following links from file to file, **Backlinks** everything that leads to it, **Both** every link. Point at a file to bring out its own links. New links appear when a note is saved.
- **From note to note**: In a rendered note or a message, click a `[[path]]` link to open its file.
- **To a thread**: Right-click a file, folder, or Notion page and choose **Add to chat** (`A` in the desktop app). Its link goes where your cursor was in the message, in the thread beside the graph, ready for you to keep typing. Without a thread on screen, it goes to your last one.
- **From a thread**: Click the graph icon after a file link to show that file in the graph beside the thread, or in the graph already open.
- **Other projects**: The graph keeps its folder when you change threads. Choose **Switch project**, the arrows next to the project name, to move it to the folder of your last thread, or open a second graph.
- **Other apps**: Double-click a design file, image, or document to open it in its Windows app. Scripts never run from the graph.

The graph works on the computer that runs Atlas.

## Globe of orders

<!-- [Atlas] A36 : globe des commandes. -->

See where your orders come from and watch new ones arrive. Choose **Globe** in the sidebar, or the globe button at the top right to open it beside your threads. Orders and figures come from Tracklog. Normal mode hides the globe.

- **Map**: Drag to turn the globe and scroll to zoom. Colors count the orders up to the date shown, by country, then by region, then by hexagon as you zoom in. Move the **Detail** slider to choose yourself, or turn **Auto** back on to follow the zoom.
- **Lines**: Each line stands where orders were delivered. It is red on the day of an order, then shrinks and turns pink over 30 days. From far away, orders less than 200 km apart share a line.
- **Time**: Drag the ruler, scroll it, or click a day. **Today** comes back to now, and play runs through the days.
- **Figures**: Choose **Sales**, **Revenue**, or **Profit** for the chart, and **Per day** or **Total**.
- **Shops**: Click a shop to hide it, or Ctrl+click to show only that one.
- **New orders**: Atlas checks every 10 minutes while the globe is open, or when you press the refresh button. A new order lights up the whole globe, unless you are looking at an earlier date or playing the days.

Postal code positions come from [GeoNames](https://www.geonames.org) (CC BY 4.0).

## Inline review comments

Select lines in any diff or workspace file to leave a review comment. Comments attach to your composer as inline context chips so you can collect feedback across multiple files and send it to the agent in one message.

## Diff settings

Configure defaults in **Settings → Diffs & pull requests**:

- **Diff layout**: Unified (stacked) or split (side-by-side).
- **Diff colors**: Standard or colorblind-friendly palettes.
- **Hide whitespace changes**: Ignore whitespace-only edits.
- **Default diff file state**: Expanded or collapsed by default.
- **Open pull requests and changes panels proactively**: Automatically open relevant panels when turns finish.
- **Open pull requests in T3 Code**: Open PR and local commit links inside T3 Code instead of an external browser (`Cmd/Ctrl+Click` always opens in your external browser).

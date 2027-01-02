# What's new

## 0.10.2 (1 Jan 2027)

**Plan tomorrow, straight away.** A new command, Plan tomorrow…, and the same item in the Today view's Plan menu. Before, tomorrow could only be planned by rating the day first.

## 0.10.1 (1 Jan 2027)

**Off the clock.** Sleep and naps fill the day without counting. A path named Sleep or Nap is off the clock until you switch it; any path can be switched from its menu (Off the clock) or Settings › Paths. Tag one entry #off for just that entry.

- Off-the-clock time still shows on the day bar (quieter) and still covers the day, so it is never a gap. It stays out of totals, Review, summaries, goals (a goal on Sleep itself still counts it), plan kept and Rate the day.
- While it runs: no "Still on Sleep?", no goal notice, and no "How was it?" when it ends. Recents only offer it near the night.
- Saved as an "Off the clock" column in the path table, shared with ObsiTime on the phone. Older versions keep the column when they save a row. The daily note's front matter totals are unchanged.

**A reminder when nothing is tracked.** Settings › Hours › Reminders › When nothing is tracked: Off, Notice, or Notice then a soft sound. Off unless you turn it on.

- After 20 minutes (10 to 60, you pick) with no timer running while you use Obsidian, a notice says "Nothing tracked since 14:10."
- Its buttons: **Start** what fits now (the block planned now, else a goal still open today, else what you usually start at this hour), **Switch…**, **Not now (1h)** and **Turn off** (with Undo).
- Never while a timer runs on any device, the phone included. Never while you are away from the computer, on a day off, outside the awake hours set on the phone, or over another Hours notice. Never if you have not tracked anything yet.
- The wording changes each time and never repeats one of the last four, so it still catches your eye. **Plain wording** keeps it the same.
- Left alone, one soft sound plays after a few minutes (you pick), once. Volume in Settings. The notice goes by itself after 10 minutes.
- Like every Hours notice, Sidebar Jump reaches its buttons.
- The day off command is now **Toggle reminders for today**: it quiets this reminder too. Hotkeys set on it keep working.
- "How was it?": the faces are one row with Sidebar Jump on. h and l (or the arrows) move along them and stop at the ends, Enter or its number picks, Esc skips, j and k move on. The number keys pick a face, never a Sidebar Jump count. Rate the day keeps 1 to 5 the same way, and the plan window keeps its own j, k, h, l and the rest.

**The goal pyramid and the one thing.** Aims, the paths that serve them and daily tasks, shared with ObsiTime on the phone in Obsidian Tasks format.

- Today has a Focus section: the one thing ("If one thing gets done, what would make it a good day?"), Try next from yesterday's improve line, daily tasks to tick or mark Not today, and step counts with +1.
- Rate the day asks Done, Partly or No for the one thing, then what got in the way, and whether you kept Try next.
- Review shows each aim with its Becoming line and steps, the paths under it and their tasks. The path menu has Aim, Add daily task and Steps. Move path to aim and Move task to path are commands.
- Ticks go in the day's note only when you tick, and a Tasks line you wrote yourself is ticked where it is, keeping its dates, tags and block id.

**Setup tips.** Hours offers a setting when your days show a clear pattern, one at a time, in Rate the day. Yes sets it, with Undo. Not now never asks again, here or on the phone, and the two never both offer on the same day. Nothing in your first week, at most one a day. Settings › Setup tips turns them off. Fresh start makes tips and suggestions learn only from a day you pick.

**Your setup, shared with the phone.**

- Week starts on Monday, Sunday or Saturday. Days off and Days off until… pause goals and streaks.
- Counts for: a path can keep another path's plan block (cleaning in a Daily tasks block).
- Day starts at: late nights count for the day before until the time you pick.
- Awake hours per weekday, a break reminder in the status bar, the shortest entry to keep, and times in your 12 or 24-hour style.
- Round times in note totals, Review, exports or everywhere. A rate per path shows money only when set.
- Runs alongside: a podcast or a drive runs with other paths, each with its own Stop. Both count.
- Ask for details when it stops, in the evening or never, and Always ask for one path. Review shows a path's time by tag and its recent notes.

**Fixed.**

- After the first change to a note, later changes to the same note (a second tick, Undo, a count going up) were sometimes refused without a word. Each write now checks only its own lines, and an error says so.
- Pickers list matches before the "New …" entry, so typing "home/clea" picks Home/Cleaning.
- Adding a column to the path table keeps empty cells as they were.

## 0.9.0 (31 Dec 2026)

**A shorter command list.** 13 commands instead of 46: the ones you repeat or bind a key to. Everything else is a button, a row or a menu the keyboard already reaches.

Removed from the command palette, and how to reach each now (a hotkey you set on one of these stops working):

- Undo the last change, Answer the note: the button on the notice.
- Timer menu: the Today header buttons, or right-click the status bar.
- Add one to a count: its row in Today, Enter.
- Add entry, Open today's note: the Today heading's menu (Menu key or Shift+F10). Switch also takes `13:00-14:10`.
- Plan tomorrow: rating today opens it. Rate yesterday: Plan today offers it while it is not rated.
- Insert day, week or month summary, Insert live block: Insert tracked time (Shift+Enter for a live block).
- Start what you usually do now: Switch marks it "usually now". Stop at its usual end: the "Longer than usual" notice.
- Join entries tracked twice today: the Overlaps section of Today.
- The five commands for selected entries: the menu of a selected row. Esc clears the selection.
- The 13 Review commands (earlier, later, today, search, day, week, month and each tab): `[`, `]` and `/` in Review, and its toolbar.

## 0.8.2 (31 Dec 2026)

**Plan today with vim keys.**

- Plan today opens with the keyboard on the list. j and k move, l goes to the day, h comes back. gi or / goes to the search box, and Esc there comes back to the list.
- In the day, x takes a block out (as in Excalidraw Hotkeys). c marks it critical.
- New setting: "Plan today opens in" the list or the search box.
- The hints at the bottom show the keys of the side you are on.
- Fix: Today shows "Day rated" right after you rate the day.

## 0.8.1 (31 Dec 2026)

- No note stays on screen for good. "Time to rate the day" goes after a minute (Rate the day stays in Today). "Still on…?" and "Away … while … ran" go after 10 minutes.

## 0.8.0 (31 Dec 2026)

**No mouse needed.**

- Plan today: press Space, move with j and k, then Enter and a path fills all the picked time. x makes it critical, d clears it, Esc stops picking. Shift and arrows pick too.
- Rate the day shows in Today from 8 pm, not earlier. Change the time in Settings, "Rate the day from". The phone app uses the same time.
- After you stop a timer, "How was it?" takes the keyboard. Press 1, 2 or 3. Esc closes it and puts you back where you were.
- New commands: **Undo the last change**, **Answer the note…** (picks a button of the note on screen), **Timer menu…**.
- Open today and Open review put the keyboard inside them.
- Review: Space picks a row. The Menu key opens the menu of a path.
- Rating today opens Plan tomorrow straight away.
- Fix: dragging a block out of the morning no longer makes the day jump.

## 0.7.2 (31 Dec 2026)

**Plan, track and rate in one flow.**

- Type your plan in the daily note by hand. Under "## Plan", lines like "- [ ] 9-10:30 School #critical" or "- [ ] 2pm gym" are your plan. A line with no end runs to the next block.
- Plan today has new rows at the top: **Fill with my usual day** (from the days you tracked), **Same as yesterday**, and **Rate yesterday** when you did not rate it yet.
- Ctrl+Z (Cmd+Z) undoes the last change in Plan today.
- The day shows a line at the time now, and a thin bar for the time you really tracked.
- **Plan tomorrow…**: a new command. Rate the day and a note offers "Plan tomorrow" at once.
- **Rate the day…**: plan kept (%), hours, focus (critical time kept), your counts and each block. Press 1, 2 or 3 (or 1 to 5 for stars). Up to three lines for "How could I improve?". All of it goes in the daily note's properties: day-rating, plan-kept, critical-minutes, improve.
- When a planned block starts, a note says "Planned now: School" with Start. When a block ends and you tracked half of it or more, it is ticked in the note. After the last block, a note asks you to rate the day.
- Today ends with "Rate the day…", or the rating once you gave it. "Change the plan…" on a plan row opens Plan today on that block.
- Count goals show in the picker: "Outreach 3/5 today".

## 0.7.1 (31 Dec 2026)

- Plan today works with the mouse. Drag the bottom edge of a block to make it longer or shorter. Drag a block to move it. Drag over free time, or click it, to plan the path picked on the left there.
- Blocks of the same path that touch are one block ("school 08:00 – 09:30"), not two.
- The keys line shows only the keys of the side you are on. The side you are on is lit, and the other side is dimmed.
- Esc in the day goes back to the list. Esc in the list closes. Ctrl+J and Ctrl+K move in the list; h goes back to the list from the day.

## 0.7.0 (31 Dec 2026)

**Plan your day.**

- **Plan today…**: a new command. Search on the left, your day in half hours on the right. Enter puts what you picked in the next free half hour; Enter again makes it longer. Shift+Enter marks it critical. Type "13:00 math" to put it at a time.
- In the day: j and k move, x marks critical, + and - change the length, J and K move the block, d removes it. Every change is saved at once.
- The plan lives in your daily note under "## Plan", as task lines you can read and edit. The ObsiTime phone app reads the same plan.
- Today shows the plan as a strip under the day bar, a **Plan** section with what you kept of each block, and "Planned 09:00 · Start" when nothing runs.
- **Count goals**: a goal like "5 times a day +1 a week" counts things you do, not time. "3/5 · Add one" shows under Goals. **Add one to a count…** is a command too.

## 0.6.1 (30 Dec 2026)

- Edit entry fixes a run left on overnight: type the real end time and, when it is after the start, the entry ends the same day. "End the same day" beside the length does it in one tap.

## 0.6.0 (24 Dec 2026)

- Sidebar Jump drives every row in Today and Review: Enter opens the row itself, `{` and `}` jump between days and sections, `h` and `l` fold them, and it starts on what runs now.
- A [[link]] in an entry's note opens that note, like a link in a note does. Ctrl+click (Cmd+click) opens it in a new tab.
- An overlap in Today opened from Sidebar Jump shows its fixes under the row, not in the corner of the window.
- Every picker's key line reads like the quick switcher: "↑↓ to navigate", "↵ to start", "esc to dismiss".
- Commands start with what they do: "Show earlier dates in review", "Search in review", "Show gaps in review", "Toggle phone reminders for today". Hotkeys you set keep working.

## 0.5.0

**Everything the phone does with your time, at the desk too.**

- Review has a **Goals** view (once a path has a goal): how far each goal got in the dates on screen, "Hit 18 of 22 days", and the run going now, "6 days in a row".
- Review has a **Year** view: a cell a day for everything tracked, then one for each path with a daily goal (full once the goal is reached). Pick any path with Path…. Arrow keys move over the days; Enter or a click opens one.
- **Where it went** says how this week compares with last week, fairly: a week still running is held against last week up to the same day and minute. "Than last week" lists the paths that moved most.
- Today's goals show their run: "Done · 6 days in a row". Point at one for this month's hits.
- **Gaps** in Review lists the overlaps in the whole range, with the same fixes as Today, and "Join all" when the phone and the desk both tracked the same stretch more than once.
- The usual task for now follows the same rule as the phone: the same weekday at about the same time, three times or more. Point at "usually now" to see why.
- What runs knows how long it usually takes. Past nearly every earlier run, its clock and the status bar dot turn amber, and once a notice asks "Still on Math? It usually takes 45m." with Stop at its usual end, Stop now or Keep. The status bar menu has "Stop at 14:50, its usual end".
- Insert week summary and Insert month summary write each goal: how far it got and the days it was hit.
- The hours block takes `show: year`: the block's year, a cell a day, for its path or tag.

**Find it and put it in your writing.**

- **Insert tracked time…** is one list of what to put in a note: today, yesterday, this or last week or month, any path, any tag, a date you type, or a search for anything you type. Enter writes plain text, Shift+Enter a live block. In a daily note the dates are about that note's day.
- A path, tag or search written as text lists the days it was done on, newest first, each a link to its daily note.
- **Find when…** searches every entry you ever tracked, newest first. Enter opens the day in Review, Ctrl+Enter its daily note, Shift+Enter links that day where you are writing.
- The hours block takes `search:`, the same search as Review: `search: essay #draft`.
- What Insert tracked time… and the Insert … summary commands write goes on lines of its own, with a blank line above it under a paragraph and after it before more words, the way Clips and Reel put a quote in. The list of days is its own paragraph under the summary.
- Insert report block puts the cursor inside the new block, ready for its options.
- Find when… Shift+Enter puts the day's link in your sentence with a space on each side, and you keep typing where you were.

**Change many entries at once.**

- Ctrl+click (Cmd+click) entries in Today, Review or a block to select them, Shift+click for a run of them, Shift+arrow keys to grow it, Ctrl+A for all. Esc clears.
- Right-click a selected entry: move them all earlier or later (pick a step, or type "-20" or "1h later"), change their path, add a tag, rate them, copy their lines or delete them. One Undo puts everything back.
- Each entry keeps its length, none leaves its day and none goes past now. Entries that cannot move stay as they are, and the notice says how many.
- While entries are selected, the count in Review and the Today total say how many, and for how long.

**Search like the phone.**

- Review's search takes `is:good` (`ok`, `bad`, `rated`, `unrated`, `running`), `has:notes`, `has:tags`, `tag:`, `after:7d`, `before:2026-12`, `>1h`, `<15m`, and a minus to leave things out: `-#chill`, `-path:Phone`, `-word`.
- Accents do not count ("cafe" finds "café"), and one slip in a longer word is forgiven ("worksheat").
- Click into an empty search box for the list of filters, like core Search. After `path:` or `tag:` it offers your own paths and tags.
- Worth it and Where it went count only what the search lets in.

**Keys for everything.**

- New commands: Start what you usually do now, Stop at its usual end, Join entries tracked twice today, and for selected entries Move earlier or later, Change path, Tag, Delete and Clear selection.
- Review commands: earlier, later, go to today, search, day, week, month, and each view by name.
- In Review, `/` searches, and `[` and `]` go earlier and later.

**Says which day, and what to do next.**

- Editing or adding an entry that is not today says its day in the title: "Edit entry · yesterday", "Edit entry · Tue 22 Dec".
- Delete entry? says the day too when it is not today, and the Undo notice says which one went: "Deleted Math 13:00 – 14:10 yesterday."
- An empty Review offers the one next step: Go to today when the dates on screen are over, Start… when they hold today, Clear search when the search finds nothing.
- Ratings off: Worth it has a Turn on ratings button. Nothing rated yet: it says how to rate.
- The key hints in the path, tag and move pickers read like the other Obsi plugins: "↵ start", "esc close".
- Insert report block is now Insert live block, the words the Insert tracked time… picker uses.
- Weeks start on, Folder and Round to say what they change.

**Remembers, and keeps things in one place.**

- A new Review opens on the view and range you picked last: Where it went by month stays Where it went by month.
- Every path menu has the same items in the same order: Start, Show in Review, Colour, Goal, Rename, Archive. Review's path rows have the full menu now, not only Show in diary.
- Archive from any path menu, with Undo.
- Settings → Paths says how much time each path holds and when you last tracked it: "41h 20m on 23 days · last yesterday".

**From the last round, not released before.**

- Overlaps in Today: when two entries claim the same minutes, keep either one whole or join them, with Undo.
- Goals and limits, shared with ObsiTime through the Goal column: Set goal… on any path, a Goals section in Today, and a notice when what runs reaches today's goal.
- Drag an edge of an entry on the day bar to change its time.
- Away from the computer for more than 10 minutes while a timer ran: a notice offers Stop at the time you left, or Keep.
- Insert day, week and month summary, and more options for the hours block (`from`, `to`, `days`, `path`, `tag`, `show`).
- Time files merge by themselves when the phone and the desk both wrote: a .gitattributes line keeps both sides, and twins are kept once.
- Faster to start and a smaller download.

**Fixed.**

- Worth it and Where it went ignored a `path:` search and counted every path.
- A path table Hours adds to ObsiTime.md goes above the phone's Auto track section, never inside it.
- After the phone and the desk both changed a day before syncing, the change you made wins. Before, the longer copy of an entry won, so a shortened end, a start moved earlier, a tag or rating you took off, or a new path came back after a sync. An entry you deleted no longer comes back either. Hours remembers what each time file looked like before the sync to tell which copy changed.
- The sync rule Hours and ObsiTime put in their folder now covers only the time files (Waiting, the imports, the month and year files). Your own notes in that folder merge the usual way again. The old rule is updated by itself when you never changed it.
- Undo after deleting an imported entry puts it back in its "Imported from" file, not in that day's daily note.
- Undo puts each entry's line back exactly as it was, spacing and all.
- Undo of a fix, a drag or a bulk change no longer starts again a timer you stopped since.
- A bulk change (path, tag, rating, move) uses each entry as it is now, not as it was when you selected it, so a tag added since is not lost.
- Joining an overlap into the entry that runs keeps it running from the earlier start. Before, an entry in between could stop the timer. When another entry starts inside the stretch, the join says so and changes nothing.
- The end of an entry that runs past midnight no longer drags, so it cannot be cut off at midnight by mistake.
- Selected entries no longer carry over into another pane, another Review range or search. Ctrl+A in a pane selects only that pane's entries.
- Typing in a daily note no longer makes Hours read and redraw everything on each save; only a change to your time lines does.
- Search, Find when… and year summaries count imported entries, and an entry the sync left twice counts once. They read only the files that changed since last time.

## 0.4.2

- Entries kept in a month or year file: Hours no longer writes totals (time-school, time-total and so on) into your daily notes. The ones it wrote before go away from a day's note the next time that day changes.
- The "Totals in the daily note" settings show only when entries are kept in daily notes.

## 0.4.1

**Stop, then one smooth walk to what is next.**

- After Stop, "How was it?" walks you through it: pick a face, then add tags, then write what you did, then pick what is next.
- Enter moves on at each step. Stop, a face, Enter, Enter opens the picker.
- The last button says "Next…". It saves everything and opens the picker. Esc in the picker leaves nothing running.
- After a Stop in Today, the keyboard goes straight to the faces.
- It stays open while you use it. × or Esc still skips.
- After a switch, nothing changes: a face still saves and closes it.

## 0.4.0

**Fix a day in seconds.**

- Type "math 13:00-14:10" in Switch to add a block you forgot. It goes in at once, with Undo. It never cuts short what runs now.
- New command: Add entry…, for a block you forgot.
- Filling a gap saves as soon as you pick the path. The notice has Edit and Undo.
- Right-click the Today heading, or a day in Review, to add an entry or open that day's note.
- Entry menu: Open note, Change path… (this entry only) and Rename path everywhere….
- New command: Open today's note.

**Stop and start from anywhere.**

- Right-click the status bar to stop, add a note, add a tag or open Today.
- With something running, the first row in Switch is Stop.
- The path you usually start around now comes first, marked "usually now".
- Stop, Delete, starts and added blocks show Undo for a few seconds.
- The status bar dot is a tiny clock of today in your path colours.
- The running row shows when it started: "14:05 · 1:12:04".

**Review that keeps its place.**

- Review keeps its view and dates after a restart.
- Click a path in Review to see its entries in the diary. Right-click any path for "Show in diary".
- Searching #math no longer finds #mathematics. path:School keeps to one path.
- The diary shows "Show more" after 200 days instead of stopping.
- Clearer empty states in Worth it, Where it went and Gaps.

**Small things.**

- Today turns to the new day at midnight, even with nothing running.
- Switch is greyed out while nothing runs. Use Start.
- Today's Tags section is open by default.
- Delete asks the same question everywhere.
- Totals update when the phone or a sync changes entries. The "Update today's totals" command is gone.
- "Merge entries from conflict copies" shows only when there are copies.
- The Review command is now "Open review".
- Renaming a path in Settings uses the same picker as the rest of Hours.
- Faster: month and year files are read once, and settings files only when they change.

## 0.3.1

- Sidebar Jump reaches "How was it?" again: j stops on the faces, Add tag and Done, and h / l move along the faces. Esc still skips it.

## 0.3.0

**Today, refined for many times a day.**

- The header buttons never move: Start or Stop (one place), Switch, Add tag, Add note, Review. Add tag and Add note are greyed out while nothing runs, not hidden. Switch works when nothing runs.
- "How was it?" sits under what runs, in its own place, and folds away when done. The list no longer jumps.
- "How was it?" works the same in Today and in the corner: a face saves it and closes it. While you type a note or a tag, Enter or Done closes it. Esc or × skips. In Today it now goes away by itself too, after the same time as the corner box, and it never comes back hours later.
- No question for a run under a minute.
- Switching from Recent shows "Switched to …" with Undo.
- After a start, stop or switch, the keyboard is on what runs (or on Start), so the arrow keys work at once.
- Clicking a tag under what runs shows only that tag's entries in Today, instead of opening search.
- Less text: the "Since 14:05" line is gone (point at the row to see it). "On phone" shows only for another device's timer.
- Gaps under 15 minutes no longer fill the list. The bar still shows them.
- The faces that showed on hover on each entry are gone. Rate an entry from its right-click menu or its edit box.
- Today no longer redraws itself every minute: only the total and the bar move.
- Stop, Add note and Add tag are only in the command palette while something runs. Commands, menus and tooltips use the same short words: Start…, Switch…, Stop, Add tag, Add note, Review.
- Rows work with Sidebar Jump: entries and gaps have names, and "How was it?" is one stop.

**Sync**

- Every change goes to your phone: edits, deletes, renames, colours and merges, not just timers. Changes the Windows switcher makes are pushed too.

**Windows switcher**

- Opened with Ctrl+Alt+T, it hides when you click away, and after Stop as well as after a start.
- Hours keeps the saved switcher up to date when its version or your settings change, and the switcher restarts into the new copy by itself. Your own key and favourites are kept. Save it once more from Settings so Hours knows where it is.

## 0.2.3

- "How was it?" shows **Tag** again, so you can tag what you just did. 0.2.1 hid it by mistake.

## 0.2.2

**The Windows switcher opens where you look.**

- Ctrl+Alt+T opens it in the middle of the screen your mouse is on, like Windows search. It no longer opens in a corner.
- To get the new switcher, copy it again from Settings, Hours.

## 0.2.1

**Today looks like a part of Obsidian.**

- What runs is one row, like a file in the File explorer: its colour, its name, and the clock on the right.
- Stop, Switch, Add a tag and Add a note are icons in the pane's header, like New note in the File explorer. The big buttons are gone.
- The note shows as a quiet line under the row. Click it, or the pencil, to change it. Enter saves, Esc leaves it as it was.
- Tags show as quiet text, as in the Tags pane, not as filled pills. A tag with its own colour shows it in its text.
- The running entry is no longer listed twice. Recent shows 5 paths. Tags starts folded.
- "How was it?" uses quiet choices instead of big buttons.
- The good/OK/bad line has no legend under it any more. Point at it to see the times.

## 0.2.0

**A big clean-up of the side bar.**

- Sync waits until you are done. It runs 20 seconds after your last change, and not while "How was it?" is open or you are typing. A switch, its rating and a tag now make one sync, not three.
- **+ Tag** turns into a small box in place, with the list under it. Enter adds a tag and keeps the box open. Esc closes it and the keyboard stays in the side bar, so Sidebar Jump works.
- Colours for paths and tags. Right-click one and pick **Colour…**: Obsidian's own colours, Custom… or Default. Tag colours are shared with every device.
- A new **Tags** section in Today: today's tags, most time first. Click one to show only its entries.
- A thin "How it felt" line under the day bar: green good, grey OK, red bad, with the time for each.
- Review › Where it went lists time per tag, with how it went.
- Windows task switcher: refuses to write into a note with a git conflict, follows the Windows light or dark theme, never shows an AutoHotkey error box, keeps its window on a screen you can see, and starts with Windows from its tray menu.

## 0.1.10

**Sync conflicts merge by themselves.**

- When git leaves conflict marks (<<<<<<< ======= >>>>>>>) in your time lines, Hours merges them: every entry from both sides, kept once. A notice says what it did.
- When an entry differs on each side, the fuller one is kept: the one with an end time, then the later end, then the one with a rating or note. Tags from both sides are kept.
- A conflict that has your own writing in it is left alone. Fix says it is a git conflict and opens the note at that line.

## 0.1.9

**Edit box and Today pane.**

- The edit box looks like Obsidian's own: settings rows, Delete on the left, Cancel and Save on the right.
- Path suggests your paths as you type, recent first. A path you don't have yet says "New path. Check the spelling." before you save.
- Start and End are plain text: type 520, 5:20, 17:05 or 5:20 pm.
- Every row works with Sidebar Jump. Escape leaves a box, the next Escape closes. Enter in a box saves.
- Today has an Edit button for what runs.
- Rename path… on entry rows, the running entry and Recent rows: pick a path to merge into, or fix the capitals (CLaude → claude).
- "Lines could not be read" shows each line. Click it to fix it in the note. An empty bullet no longer counts as unreadable.

## 0.1.8

**Windows task switcher.**

- On Windows, Settings › Windows task switcher saves a small always-on-top window (needs AutoHotkey v2). Start, switch and stop timers from any app. Ctrl+Alt+T shows or hides it.
- It writes your daily notes the same way Hours does, and refuses to write when it is not sure.

## 0.1.7

**Review is a Bases table.**

- Diary shows what a Bases table view shows under its toolbar: a header row (Time, Path, Note, How it went, Duration), one group per day with the date, the day's total and ★ in its heading, and a row per entry.
- It uses the full width of the pane, like Bases. Notes keep their tags as tags; what runs now shows its minutes in the accent colour.
- Gaps, Each day and Rating by path are tables too. Where it went stays a tree.
- Click a row to edit it, right-click for its menu. Arrow keys move through rows and fold days; Sidebar Jump reaches every row.
- In a side bar the Note column gives way, so the rest fits without scrolling.

**Newest first.**

- Today's list and each day in Review start with what runs now, then the most recent entry, down to the first one of the day. Gaps sit between the entries around them.
- The day strip still runs from midnight on the left to midnight on the right.

## 0.1.6

- Settings end with Part of the Obsi family: ObsiTube, ObsiRead, ObsiLearn, ObsiTime, Clips, Reel and Spaced Writing, each with Get it.

**Review looks like it shipped with Obsidian.**

- The top is a Bases view's: **Diary ⇕** picks the view (Diary, Worth it, Where it went, Gaps) from a menu, the count sits next to it, and the dates sit on the right with **‹ ›** and **Today**. Click the dates to pick Day, Week or Month.
- Search is the plain search row Bases has, with a count at the end.
- Days look like files in core Search: a row with the date, the day's total at the end, and an arrow that folds it.
- The list keeps to your note width when **Readable line length** is on, so it no longer floats in a narrow strip or stretches across a wide pane.
- Worth it: Each day and Rating by path fold like Backlinks. Click a day to open it.
- Arrow keys move through the rows, as in Today.
- In a side bar, the count gives way so the dates still fit.

**Today has one button at the top.**

- Start, Stop, Switch, the note and **+ Tag** are already in the panel, so their copies at the top are gone. **Open review** stays.
- Every one is still a command, so your hotkeys keep working.

## 0.1.5

**Your phone has it when you open it.**

- With Obsidian Git on, starting, stopping or switching a timer pushes your vault about 5 seconds later. A switch makes one push, not two.
- ObsiTime on your phone pulls when it opens, so what runs on the desk is already there.
- Turn it off in Settings → Hours → **Sync after timer changes**. The setting shows only when Obsidian Git is on, on that device.
- Without Obsidian Git, nothing changes.

## 0.1.4

**Today looks like the rest of Obsidian.**

- The side panel is built from Obsidian's own parts: rows like Outline and Backlinks, sections that fold like Backlinks, the theme's own buttons and colours. It follows any theme, light or dark.
- What runs now sits on the panel, not in a box: path and time on one line, then its tags, its note, Stop and Switch.
- Click what runs to edit it, while it runs.

**Tags.**

- **+ Tag** under what runs adds a tag. Pick one you used lately or any tag in your vault, or type a new one.
- Tags show as pills, like in Properties. Click one to search your vault for it; × removes it.
- Tags are written into the entry's line as `#tags`, after the note, so Obsidian's tag pane and search see them.
- Add tags in the edit box, in the box that asks how it went after Stop, and with the new **Tag the running entry** command (also a button at the top of Today).
- Tags in Today, Review and the hours block can be clicked to search for them.

**"How was it?" asks in Today.**

- Stop in Today, and "How was it?" shows right there, where Stop was: Bad · OK · Good, tags, a note, Done and Skip. No box pops up in the corner.
- The keyboard goes to it: arrow keys move between Bad, OK and Good, Enter picks, Enter in the note saves, Esc skips.
- With Today out of sight (side bar closed, or Stop from a command or the status bar), the small box in the corner asks as before.

**Every part works from the keyboard.**

- Up and down move between rows, left folds a section, right opens it, Enter opens a row, as in the File explorer.
- The Menu key or Shift+F10 opens a row's menu.
- Sidebar Jump reaches everything in Today: what runs, its tags, the note box, Stop and Switch, "How was it?", recents and every entry. `m` opens an entry's menu.
- A tag pill is one stop: Enter searches for it, Delete removes it.
- The keyboard stays where it was when Today updates.

**A menu on every entry.**

- Right-click an entry, press and hold on a phone, or press the Menu key: Edit, Bad, OK, Good, Tags, Copy line, Delete.

## 0.1.3

**Today stays in reach in the side bar.**

- On a computer, when the side bar has more tabs than fit, Today's tab could sit under the window's minimise and close buttons. Opening Today now slides the tab strip so its tab shows and can be clicked.
- On a phone without the floating bar, the last entry in Today could hide under the buttons row at the bottom. It now scrolls clear.

## 0.1.2

**Imported time lives in its own file.**

- Time brought in from another app (from ObsiTime's Import) sits in one file, `Obsi/ObsiTime/Imported from <app>.md`, never in your daily notes. Today, the hours block and Review count it like any day.
- Delete that file and the imported time is gone, all at once.
- Editing an imported entry changes its line in that file, and nothing else.
- Reading a year in Review is quicker: the imported file and Waiting.md are read once, not once per day.
- An entry in a daily note wins over the same entry in an imported file.

**Your own text is never touched.**

- Every write is checked first. Hours may change only its own lines: its entries, its markers and its number totals. If a change would drop or alter anything you wrote, nothing is written.
- A note Hours cannot write safely doesn't lose your entry. It waits in `Waiting.md` and moves in once the note can take it.
- A property of yours that has the same name as a total, like `time-total: lots`, stays as it is. The totals skip that note.
- If an entry block's end marker was deleted, the new one goes right after the entries, never after text you typed below them.
- A note that isn't plain UTF-8 text is left as it was.
- A note that starts with a byte order mark keeps it first when properties are added.

## 0.1.1

**Hours works fully on its own.**

- Totals go into your daily notes with no setup. Before, they waited for a phone that might not exist.
- With more than one device, still only one writes the totals. **Written by** starts on **Automatic**.
- Renaming this device keeps it the totals writer.
- Settings and the README no longer assume the phone app. ObsiTime on your phone is an optional extra.
- **Day off today** shows only when another device uses the vault: it quiets the phone's reminders, and the plugin sends none.
- The path search says what to type when there are no paths yet.

## 0.1.0

**Hours: life time tracking in your daily notes.**

- Start, stop and switch from Today, the status bar or the command palette.
- One search box for paths: recent ones first, `sch/ma` finds `School/Math`, `-15` starts 15 minutes ago.
- Paths as deep as you like. Totals roll up to the parent.
- After a stop, rate it Bad, OK or Good and add a line. The box goes away by itself.
- Today: what runs, recent paths, the day as a bar, gaps to fill.
- Review: a diary you can search, Worth it, Where it went and Gaps, by day, week or month.
- The `hours` code block for any note, day or range.
- Entries go in your daily notes, a file per month or a file per year. Uses your Daily notes or Periodic Notes settings and your template.
- Totals in the daily note's properties, for Bases and Dataview.
- Each device writes between its own markers, so syncing never mixes lines.
- Rename, merge, colour and archive paths in Settings.
- A small API for Dataview: `day`, `totals`, `running`.

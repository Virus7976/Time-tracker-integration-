# Hours

Track your day in your daily notes. Start what you are doing, stop when you are done, rate how it went and add a line about it. Later, read your days back like a diary and see where the time went and whether it was worth it.

Hours works on its own, on desktop, phones and tablets. Entries are plain lines in your notes: no account, no server, nothing else to install.

## Start

1. Install and turn on the plugin.
2. Click the timer in the ribbon. **Today** opens on the right.
3. Press **Start…** and type what you are doing: `School/Math`. Paths can be as deep as you like. Recent paths come first.
4. Press **Stop** when you are done. A small box asks how it went: **Bad**, **OK** or **Good**, and a line about it if you like. It goes away by itself.

While something runs, the status bar shows it and its time. Click it to switch.

## Picking a path

One search box. Type a bit of each part: `sch/ma` finds `School/Math`. Press Enter on **Start …** to make a new path.

Add `-15` at the end to start 15 minutes ago: `Gym -15`.

## Commands

| Command | What it does |
|---|---|
| **Switch…** | Stops what runs and starts something else. |
| **Stop** | Stops what runs. |
| **Add a note to the running entry** | Adds a line to what runs now. |
| **Open today** | Opens Today in the right side bar. |
| **Open review** | Opens Review in a tab. |
| **Day off today: no phone reminders** | Only with the ObsiTime phone app: it sends no reminders today. Run it again to undo. |
| **Merge entries from conflict copies** | Brings entries back from sync conflict copies, then moves the copies to the trash. |
| **Update today's totals** | Writes today's totals into the daily note now. |

## Today

What runs now, your recent paths, and today as a bar with every entry under it. Click an entry to change it. Click a gap to fill it. Unrated entries show **Bad · OK · Good** on hover.

## Review

**Day**, **Week** or **Month**, with the arrows to go back.

- **Diary**: every entry with its rating and note, day by day.
- **Worth it**: how much time you rated Good, and the rating of each path.
- **Where it went**: time per path, rolled up (`School` counts `School/Math`).
- **Gaps**: the time you did not track. Click one to fill it.

The search box searches every note and path you ever wrote. Type a month (`march`) to go there.

## The hours block

Put this in any note:

````
```hours
```
````

It shows the day of a daily note, or today. Options, one per line:

| Option | Example | |
|---|---|---|
| `range` | `range: week` | `day`, `week` or `month` around the date. |
| `date` | `date: yesterday` | A date, `today`, `yesterday` or `tomorrow`. |
| `from`, `to` | `from: 2026-12-01` | Any range of dates. |
| `path` | `path: School` | Only this path and the ones under it. |
| `show` | `show: bar, totals` | Any of `bar`, `totals`, `worth`, `list`. All by default. |

## Where entries go

Pick it in **Settings → Hours → Storage**.

- **Daily notes** (default): under a `# Time` heading in each daily note. Hours uses the folder, date format and template of your Daily notes or Periodic Notes settings. A missing daily note is made from your template; Templater code in it is left as it is.
- **One file per month** or **One file per year**: in `Obsi/ObsiTime`, with a heading per day.

Changing it offers to move your entries. Each one is copied and checked before its old line is removed.

Turn off **Show entries in the note** to keep the lines in a hidden comment.

Your settings are kept in `Obsi/ObsiTime/ObsiTime.md`, with a table of your paths (colour, goal, keywords, old names). It is made the first time you change a setting or a path. With **Make the daily note when missing** off, entries wait in `Obsi/ObsiTime/Waiting.md` until you make the note. Hours makes no other files.

### Totals

Hours writes the day's totals into the daily note's properties, for Bases and Dataview:

```yaml
time-total: 795
time-untracked: 635
time-good: 285
time-rating: 4
time-school: 240
time-body: 480
```

Pick the prefix, the keys and the path depth in **Settings → Hours → Totals in the daily note**.

With more than one device, only one writes them, counting every device's entries, so syncing never fights over them. **Written by** is **Automatic** at first: the first device by name writes. Pick another there if you like.

## The format

Each device writes only between its own markers, so two devices never edit the same lines:

```
# Time
%% hours desk %%
- 07:10 – 09:00 **School/Math/Homework** ★5 Finished the 1.8 worksheet #focus ^tp0002
- 13:00 – **School/Physics** ^td0007
%% /hours desk %%
```

- Start and end in 24-hour time. No end: it is running, or it ends where the next entry starts.
- `+1` after the end: it ends the next day (`23:00 – 06:40+1`).
- `★1` to `★5` is the rating. Bad is 1, OK is 3, Good is 5.
- The note is plain Markdown: tags and links work. Tags you add in Hours (**+ Tag**, or **Tags…** on a row) are written here as `#tags`, so Obsidian's tag pane and search find them.
- `^id` keeps the line findable when it changes.

You can write or edit these lines by hand.

## More than one device

Give each device its own name in **Settings → Hours → Device name**. Each device writes only between its own markers, so a synced vault never mixes lines. Today and Review show every device's entries.

## ObsiTime on your phone (optional)

Hours needs nothing else. If you also use the ObsiTime app on your Android phone, it writes the same lines in the same vault and reads the same settings file. Then you can track on the phone and read it back here. The phone also sends reminders; the **Day off today: no phone reminders** command quiets them for a day. The plugin itself sends no reminders.

## Paths

**Settings → Hours → Paths** lists every path. Give one a colour (paths under it get a lighter shade), rename it, merge it into another or archive it. A rename leaves old lines as they are: the old name points to the new one.

## For Dataview

```js
const hours = app.plugins.plugins.hours.api;
await hours.day("2026-12-18");          // entries, total, rating, gaps
await hours.totals("2026-12-01", "2026-12-31", { by: 1 }); // minutes per path
await hours.running();                  // what runs now, or null
```

## Settings

| Setting | |
|---|---|
| Device name | This device's entries are kept under this name. `desk` by default. |
| Weeks start on | Monday or Sunday. |
| Timer in the status bar | On or off. |
| After a stop | Rating scale (Bad · OK · Good, stars or off), when to ask, how long the box stays. |
| Storage | See above. |
| Totals in the daily note | See above. |
| Paths | See above. |

## License

MIT

; ---------------------------------------------------------------------------
; Hours switcher. Everything below is the same for every vault; the settings
; above it are written by the Hours plugin (Settings > Hours > Windows task
; switcher). Source: src/switcher.ahk in the Hours plugin repo.
;
; It reads and writes entries exactly as Hours and ObsiTime do (src/core in
; the plugin): one line per entry inside this device's region,
;   %% hours desk %%
;   - 14:05 - **School/Math** ^t8a1c4
;   %% /hours desk %%
; Every write reads the file fresh, changes one line inside our region, checks
; that none of your own lines changed, and replaces the file in one step.
; ---------------------------------------------------------------------------

SharedPath := "Obsi/ObsiTime/ObsiTime.md"
WaitingPath := "Obsi/ObsiTime/Waiting.md"
DAYMIN := 1440
WS := " `t`r`n`v`f"
EnDash := Chr(0x2013), EmDash := Chr(0x2014), StarCh := Chr(0x2605), BT := Chr(96)
LineRe := "^\s*[-*+]\s+(\d{1,2}:\d{2})\s*[" EnDash EmDash "-]\s*(?:(\d{1,2}:\d{2})(?:\s*\+(\d{1,2}))?\s+)?\*\*([^*]+?)\*\*(?:\s+" StarCh "\s?([1-5])(?=\s|$))?(.*?)$"
LooksRe := "^\s*[-*+]\s+\d{1,2}:\d{2}\s*[" EnDash EmDash "-]"
OpenRe := "^\s*%%\s*hours\s+([\w-]+)\s*(%%)?\s*$"
CloseRe := "^\s*(%%)?\s*/hours\s+([\w-]+)\s*(%%)?\s*$"
HeadRe := "^(#{1,6})\s+(.*?)\s*#*\s*$"
DayHeadRe := "^#{1,6}\s+(\d{4}-\d{2}-\d{2})\s*$"
FenceRe := "^\s*(" BT BT BT "+|~~~+)"
HoursFenceRe := "^\s*(" BT BT BT "+|~~~+)\s*hours\b"
MonthNames := ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
DayNames := ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
B36 := "0123456789abcdefghijklmnopqrstuvwxyz"

Live := {heading: Heading, listEntries: ListEntries, rows: [], aliases: Map(), colours: Map(), extras: Map(), archived: Map(), problem: ""}
CurRun := ""            ; what runs now, any device
RecentList := []        ; recent paths, most likely first
SeenPaths := []         ; every path of the last two weeks
LocalStart := {id: "", tick: 0}   ; an entry started here: its clock starts at 0:00
Stamps := ""            ; the watched files as last read
RowItems := []          ; what each row button stands for
SelRow := 1
ShownByKey := false
TickCount := 0
NowOverride := ""       ; tests: a fixed time, YYYYMMDDHHMISS
TestIds := []           ; tests: entry ids to hand out, in order
RowCount := 7
BaseName := RegExReplace(A_ScriptName, "\.[^.]*$")
IniFile := A_ScriptDir "\" BaseName ".ini"
StartupLink := A_Startup "\" BaseName ".lnk"
Headless := A_Args.Length >= 1 && A_Args[1] = "--headless"   ; tests: no window, no hotkey
ShotMode := A_Args.Length >= 1 && A_Args[1] = "--shot"       ; tests: window far off screen, no hotkey

UI := {Bg: "202020", Footer: "1B1B1B", Border: "505050", Text: "FFFFFF", Muted: "9D9D9D", Error: "FF99A4",
    Btn: "2D2D2D", BtnHot: "323232", BtnDown: "272727", RowHot: "2D2D2D", RowSel: "383838"}
UI.Accent := AccentColor()
UI.AccentHot := Mix(UI.Accent, "FFFFFF", 0.10)
UI.AccentDown := Mix(UI.Accent, UI.Footer, 0.20)
UI.AccentText := "000000"
OwnerBtns := Map()
OwnerBoxes := Map()
G := "", PathTxt := "", ClockTxt := "", StopBtn := "", Search := "", StatusTxt := "", RowBtns := []

if !Headless {
    EnableDarkMode()
    BuildGui()
    SetupTray()
    HotIf (*) => IsObject(G) && WinActive("ahk_id " G.Hwnd)
    Hotkey "Up", (*) => MoveSel(-1)
    Hotkey "Down", (*) => MoveSel(1)
    Hotkey "Enter", (*) => StartSel()
    Hotkey "NumpadEnter", (*) => StartSel()
    Hotkey "Escape", (*) => EscapeKey()
    HotIf
    KeyProblem := ""
    if !ShotMode {
        try Hotkey ShowHideKey, (*) => ToggleWin()
        catch
            KeyProblem := "The key " ShowHideKey " could not be set. Change ShowHideKey at the top of this file."
    }
    OnMessage(0x2B, OnOwnerDraw)      ; WM_DRAWITEM: buttons, rows and the search box
    OnMessage(0x200, OnHover)         ; WM_MOUSEMOVE: hover colour
    OnMessage(0x2A3, OnHover)         ; WM_MOUSELEAVE
    OnMessage(0x201, OnDrag)          ; WM_LBUTTONDOWN: drag the window by its background
    OnMessage(0x232, OnMoved)         ; WM_EXITSIZEMOVE: remember where it was put
    RefreshAll()
    if ShotMode && A_Args.Length >= 2 {                 ; tests: a query typed in
        Search.Value := A_Args[2]
        FillRows()
    }
    ShowWin(false)
    if KeyProblem != ""
        SetStatus(KeyProblem, true)
}

; ================================================================= time

NowTs() => NowOverride != "" ? NowOverride : A_Now
TsDate(ts) => SubStr(ts, 1, 4) "-" SubStr(ts, 5, 2) "-" SubStr(ts, 7, 2)
TsMinute(ts) => Integer(SubStr(ts, 9, 2)) * 60 + Integer(SubStr(ts, 11, 2))
TsPoint(ts) => {date: TsDate(ts), minute: TsMinute(ts)}
NowPoint() => TsPoint(NowTs())
DateTs(date, minute := 0) => StrReplace(date, "-") Format("{:02}{:02}00", minute // 60, Mod(minute, 60))
AddDays(date, n) => FormatTime(DateAdd(DateTs(date), n, "Days"), "yyyy-MM-dd")
DaysBetween(a, b) => DateDiff(DateTs(b), DateTs(a), "Days")
IsYmd(s) => RegExMatch(s, "^\d{4}-\d{2}-\d{2}$") && IsTime(StrReplace(s, "-"))

Hhmm(minute) {
    m := Mod(Mod(Floor(minute), DAYMIN) + DAYMIN, DAYMIN)
    return Format("{:02}:{:02}", m // 60, Mod(m, 60))
}

ParseHhmm(s) {
    if !RegExMatch(Trim(s, WS), "^(\d{1,2}):(\d{2})$", &m)
        return ""
    hh := Integer(m[1]), mi := Integer(m[2])
    return (hh > 23 || mi > 59) ? "" : hh * 60 + mi
}

ClockText(sec) {
    sec := Max(0, sec)
    hh := sec // 3600, mm := Mod(sec, 3600) // 60, ss := Mod(sec, 60)
    return hh > 0 ? Format("{}:{:02}:{:02}", hh, mm, ss) : Format("{}:{:02}", mm, ss)
}

Duration(minutes) {
    minutes := Max(0, Round(minutes))
    hh := minutes // 60, r := Mod(minutes, 60)
    return hh = 0 ? r "m" : r = 0 ? hh "h" : hh "h " r "m"
}

Ordinal(n) {
    s := Mod(n, 100)
    if s >= 11 && s <= 13
        return n "th"
    k := Mod(n, 10)
    return n (k = 1 ? "st" : k = 2 ? "nd" : k = 3 ? "rd" : "th")
}

; A date ("2026-12-19") in a moment format, as Obsidian names daily notes.
; Only date tokens; a format with week tokens is refused, never guessed.
FormatDate(date, fmt) {
    static tokens := ["YYYY", "GGGG", "gggg", "MMMM", "MMM", "dddd", "DDDD", "ddd", "DDD", "YY", "MM", "Do", "DD", "dd",
        "WW", "ww", "HH", "mm", "M", "D", "d", "Q", "W", "w", "H", "m", "E", "e", "A", "a"]
    y := Integer(SubStr(date, 1, 4)), mo := Integer(SubStr(date, 6, 2)), dd := Integer(SubStr(date, 9, 2))
    ts := DateTs(date)
    wd := Integer(FormatTime(ts, "WDay")) - 1
    yd := Integer(FormatTime(ts, "YDay"))
    out := "", i := 1, n := StrLen(fmt)
    while i <= n {
        ch := SubStr(fmt, i, 1)
        if ch == "[" {
            j := InStr(fmt, "]", true, i + 1)
            if j {
                out .= SubStr(fmt, i + 1, j - i - 1)
                i := j + 1
                continue
            }
        }
        tok := ""
        for t in tokens {
            if SubStr(fmt, i, StrLen(t)) == t {
                tok := t
                break
            }
        }
        if tok = "" {
            out .= ch
            i++
            continue
        }
        i += StrLen(tok)
        switch tok, true {
            case "YYYY": out .= Format("{:04}", y)
            case "YY": out .= Format("{:02}", Mod(y, 100))
            case "MMMM": out .= MonthNames[mo]
            case "MMM": out .= SubStr(MonthNames[mo], 1, 3)
            case "MM": out .= Format("{:02}", mo)
            case "M": out .= mo
            case "DDDD": out .= Format("{:03}", yd)
            case "DDD": out .= yd
            case "Do": out .= Ordinal(dd)
            case "DD": out .= Format("{:02}", dd)
            case "D": out .= dd
            case "dddd": out .= DayNames[wd + 1]
            case "ddd": out .= SubStr(DayNames[wd + 1], 1, 3)
            case "dd": out .= SubStr(DayNames[wd + 1], 1, 2)
            case "d": out .= wd
            case "Q": out .= (mo - 1) // 3 + 1
            default: throw Error("The date format " fmt " uses " tok ", which this window cannot write.")
        }
    }
    return out
}

; ================================================================= files

class UnsafeWrite extends Error {
}
class ChangedWhileWriting extends Error {
}

VaultFile(rel) => RTrim(VaultPath, "\/") "\" StrReplace(rel, "/", "\")
StripBom(s) => SubStr(s, 1, 1) == Chr(0xFEFF) ? SubStr(s, 2) : s
HasFile(rel) => FileStamp(VaultFile(rel)) != ""

; Last write time and size of a file, "" when it is not there.
FileStamp(p) {
    buf := Buffer(36, 0)
    if !DllCall("GetFileAttributesExW", "Str", p, "Int", 0, "Ptr", buf)
        return ""
    if NumGet(buf, 0, "UInt") & 0x10
        return ""
    return NumGet(buf, 20, "UInt") "." NumGet(buf, 24, "UInt") "." NumGet(buf, 28, "UInt") "." NumGet(buf, 32, "UInt")
}

; {text, bom, stamp}, or "" when the file is not there.
ReadNote(rel) {
    p := VaultFile(rel)
    stamp := FileStamp(p)
    if stamp = ""
        return ""
    buf := FileRead(p, "RAW")
    size := buf.Size
    bom := size >= 3 && NumGet(buf, 0, "UChar") = 0xEF && NumGet(buf, 1, "UChar") = 0xBB && NumGet(buf, 2, "UChar") = 0xBF
    skip := bom ? 3 : 0
    text := size > skip ? StrGet(buf.Ptr + skip, size - skip, "UTF-8") : ""
    return {text: text, bom: bom, stamp: stamp}
}

; Writes a new file next to the note, then puts it in the note's place in one
; step. "changed" when the note changed since it was read (nothing written).
WriteNoteFile(rel, text, bom, stamp) {
    p := VaultFile(rel)
    SplitPath p, , &dir
    if !DirExist(dir)
        DirCreate dir
    tmp := dir "\.hours-switcher-" A_TickCount "-" Random(1000, 9999) ".tmp"
    f := FileOpen(tmp, "w", bom ? "UTF-8" : "UTF-8-RAW")
    f.Write(text)
    f.Close()
    if FileStamp(p) !== stamp {
        try FileDelete tmp
        return "changed"
    }
    flags := stamp = "" ? 0x8 : 0x9       ; MOVEFILE_WRITE_THROUGH, + REPLACE_EXISTING for a file that is there
    if !DllCall("MoveFileExW", "Str", tmp, "Str", p, "UInt", flags) {
        code := A_LastError
        try FileDelete tmp
        if stamp = "" && FileStamp(p) != ""
            return "changed"
        throw OSError(code)
    }
    return "ok"
}

; Changes a note from a fresh read. fn gets the text and returns the new text.
ProcessNote(rel, fn) {
    loop 4 {
        n := ReadNote(rel)
        if !n
            throw Error("Missing " rel)
        if InStr(n.text, Chr(0xFFFD))
            throw UnsafeWrite(rel " is not plain UTF-8 text, so it was left as it was.")
        nx := fn(n.text)
        if nx == n.text
            return
        if !KeepsTheirText(n.text, nx)
            throw UnsafeWrite("Did not change " rel ": the change would have touched your own text.")
        if WriteNoteFile(rel, nx, n.bom, n.stamp) = "ok"
            return
        Sleep 150
    }
    throw ChangedWhileWriting(rel " changed while saving. Nothing was written; try again.")
}

CreateNote(rel, text) {
    if HasFile(rel)
        return
    WriteNoteFile(rel, text, false, "")
}

; ================================================================= lines

; A note as lines, each with its own line ending, so a note is written back
; byte for byte apart from the lines we change.
class NoteLines {
    __New(text) {
        this.lines := [], this.ends := []
        crlf := 0, lf := 0
        parts := StrSplit(text, "`n")
        last := parts.Length
        for i, part in parts {
            if i = last {
                if part != ""
                    this.lines.Push(part), this.ends.Push("")
                break
            }
            if SubStr(part, -1) == "`r"
                this.lines.Push(SubStr(part, 1, -1)), this.ends.Push("`r`n"), crlf++
            else
                this.lines.Push(part), this.ends.Push("`n"), lf++
        }
        this.eol := crlf > lf ? "`r`n" : "`n"
    }

    Count => this.lines.Length

    ; Puts the lines of add in so the first one is line i.
    Insert(i, add) {
        if !add.Length
            return
        ends := []
        for _ in add
            ends.Push(this.eol)
        if i = this.lines.Length + 1 && i > 1 && this.ends[i - 1] == "" {
            this.ends[i - 1] := this.eol
            ends[ends.Length] := ""
        }
        this.lines.InsertAt(i, add*)
        this.ends.InsertAt(i, ends*)
    }

    Remove(i, count := 1) {
        if count <= 0
            return
        toEnd := i + count - 1 >= this.lines.Length
        finalEnd := this.ends[this.ends.Length]
        this.lines.RemoveAt(i, count)
        this.ends.RemoveAt(i, count)
        if toEnd && this.lines.Length && finalEnd == ""
            this.ends[this.lines.Length] := ""
    }

    Text() {
        s := ""
        for i, t in this.lines
            s .= t this.ends[i]
        return s
    }
}

; ================================================================= entry lines

CleanPath(p) {
    p := RegExReplace(p, "[*\r\n^\[\]|]")
    out := ""
    for seg in StrSplit(p, "/") {
        seg := Trim(RegExReplace(seg, "\s+", " "), WS)
        if seg != ""
            out .= (out = "" ? "" : "/") seg
    }
    return out
}
KeyOf(p) => StrLower(CleanPath(p))
CleanFolder(p) {
    out := ""
    for seg in StrSplit(StrReplace(p, "\", "/"), "/") {
        seg := Trim(seg, WS)
        if seg != "" && seg != "." && seg != ".."
            out .= (out = "" ? "" : "/") seg
    }
    return out
}
CleanNote(note) => Trim(RegExReplace(RegExReplace(note, "\s*[\r\n]+\s*", " "), "\s\^[A-Za-z0-9-]+\s*$"), WS)
LooksLikeEntry(t) => RegExMatch(t, LooksRe)

; One entry line, or "" when the line is not one.
ParseLine(t) {
    if !RegExMatch(RegExReplace(t, "\r$"), LineRe, &m)
        return ""
    start := ParseHhmm(m[1])
    if start = ""
        return ""
    stop := ""
    if m[2] != "" {
        e := ParseHhmm(m[2])
        if e = ""
            return ""
        plus := m[3] != "" ? Integer(m[3]) : 0
        stop := e + plus * DAYMIN
        if m[3] = "" && stop < start
            stop += DAYMIN
    }
    path := CleanPath(m[4])
    if path = ""
        return ""
    rest := m[6], id := ""
    if RegExMatch(rest, "\s\^([A-Za-z0-9-]+)\s*$|^\^([A-Za-z0-9-]+)\s*$", &im) {
        id := im[1] != "" ? im[1] : im[2]
        rest := SubStr(rest, 1, im.Pos - 1)
    }
    return {id: id, start: start, end: stop, path: path, rating: m[5] != "" ? Integer(m[5]) : "", note: Trim(rest, WS), hasId: id != ""}
}

; The one exact form: - 14:05 <en dash> 15:00 **School/Math** <star>4 note ^t8a1c4
FormatLine(e) {
    s := "- " Hhmm(e.start) " " EnDash " "
    if e.end != "" {
        days := Floor(e.end / DAYMIN)
        s .= Hhmm(e.end) (days > 0 ? "+" days : "") " "
    }
    s .= "**" CleanPath(e.path) "**"
    if e.rating != ""
        s .= " " StarCh Min(5, Max(1, Round(e.rating)))
    note := CleanNote(e.note)
    if note != ""
        s .= " " note
    return s " ^" e.id
}

NewId() {
    global TestIds
    if TestIds.Length
        return TestIds.RemoveAt(1)
    s := "t"
    loop 6
        s .= SubStr(B36, Random(1, 36), 1)
    return s
}

; The id Hours gives a hand-typed line with none (from its start and path).
DerivedId(start, path) {
    s := start "|" StrLower(path)
    hv := 2166136261
    loop StrLen(s) {
        hv := hv ^ NumGet(StrPtr(s), (A_Index - 1) * 2, "UShort")
        hv := (hv * 16777619) & 0xFFFFFFFF
    }
    v := Mod(hv, 2176782336)
    b := ""
    loop {
        b := SubStr(B36, Mod(v, 36) + 1, 1) b
        v := v // 36
    } until v = 0
    return "t" SubStr("000000" b, -6)
}

; ================================================================= regions

OpenMarker(dev, hidden) => hidden ? "%% hours " dev : "%% hours " dev " %%"
CloseMarker(dev, hidden) => hidden ? "/hours " dev " %%" : "%% /hours " dev " %%"

FmRange(l) {
    if !l.Count || RTrim(StripBom(l.lines[1]), WS) !== "---"
        return ""
    loop l.Count - 1 {
        t := RTrim(l.lines[A_Index + 1], WS)
        if t == "---" || t == "..."
            return [1, A_Index + 1]
    }
    return ""
}

; Which lines are front matter or inside a code fence (never markers or headings).
CodeMask(l) {
    mask := []
    loop l.Count
        mask.Push(false)
    fm := FmRange(l)
    i := 1
    if fm {
        loop fm[2]
            mask[A_Index] := true
        i := fm[2] + 1
    }
    fence := ""
    while i <= l.Count {
        t := l.lines[i]
        hit := RegExMatch(t, FenceRe, &m)
        if fence != "" {
            mask[i] := true
            if hit && SubStr(m[1], 1, 1) == SubStr(fence, 1, 1) && StrLen(m[1]) >= StrLen(fence) && Trim(t, WS) == m[1]
                fence := ""
        } else if hit {
            fence := m[1]
            mask[i] := true
        }
        i++
    }
    return mask
}

FindRegions(l) {
    mask := CodeMask(l)
    out := [], cur := ""
    loop l.Count {
        i := A_Index
        if mask[i]
            continue
        t := l.lines[i]
        if RegExMatch(t, OpenRe, &o) {
            if cur
                cur.end := i - 1, out.Push(cur)
            cur := {device: StrLower(o[1]), open: i, close: 0, end: i, hidden: o[2] = ""}
            continue
        }
        if cur && RegExMatch(t, CloseRe, &c) && StrLower(c[2]) == cur.device {
            cur.close := i, cur.end := i - 1, out.Push(cur), cur := ""
            continue
        }
        if cur && RegExMatch(t, HeadRe) && !RegExMatch(t, DayHeadRe)
            cur.end := i - 1, out.Push(cur), cur := ""
    }
    if cur
        cur.end := l.Count, out.Push(cur)
    for r in out
        if !r.close
            while r.end > r.open && Trim(l.lines[r.end], WS) = ""
                r.end--
    return out
}

FindRegion(l, dev) {
    for r in FindRegions(l)
        if r.device == dev
            return r
    return ""
}

; Every entry in every region. date: the day of a daily note; in month and
; year files day headings set it.
ParseDoc(l, date := "") {
    regions := FindRegions(l)
    entries := [], bad := []
    for r in regions {
        day := date
        i := r.open + 1
        while i <= r.end {
            t := l.lines[i]
            if Trim(t, WS) != "" {
                if RegExMatch(t, DayHeadRe, &dh) {
                    if IsYmd(dh[1])
                        day := dh[1]
                } else {
                    e := ParseLine(t)
                    if e && day != "" {
                        if e.id = ""
                            e.id := DerivedId(e.start, e.path)
                        e.device := r.device, e.date := day, e.line := i
                        entries.Push(e)
                    } else
                        bad.Push({device: r.device, line: i, text: t})
                }
            }
            i++
        }
    }
    return {regions: regions, entries: entries, bad: bad}
}

HeadingIndex(l, name, mask) {
    want := StrLower(Trim(name, WS))
    loop l.Count {
        if !mask[A_Index] && RegExMatch(l.lines[A_Index], HeadRe, &m) && StrLower(Trim(m[2], WS)) == want
            return [A_Index, StrLen(m[1])]
    }
    return ""
}

SectionEnd(l, at, level, mask) {
    i := at + 1
    while i <= l.Count {
        if !mask[i] && RegExMatch(l.lines[i], HeadRe, &m) && StrLen(m[1]) <= level && !RegExMatch(l.lines[i], DayHeadRe)
            return i
        i++
    }
    return l.Count + 1
}

RegionLast(r) => r.close ? r.close : r.end

; Makes sure this device's region is there, with the right markers.
EnsureRegion(l, dev, place) {
    o := OpenMarker(dev, place.hidden), c := CloseMarker(dev, place.hidden)
    r := FindRegion(l, dev)
    if r {
        if l.lines[r.open] !== o
            l.lines[r.open] := o
        if !r.close
            l.Insert(CloseAt(l, r), [c])
        else if l.lines[r.close] !== c
            l.lines[r.close] := c
        return FindRegion(l, dev)
    }
    mask := CodeMask(l)
    others := FindRegions(l)
    at := 0
    if place.heading != "" {
        hd := HeadingIndex(l, place.heading, mask)
        if hd {
            stop := SectionEnd(l, hd[1], hd[2], mask)
            last := 0
            for x in others
                if x.open > hd[1] && x.open < stop
                    last := Max(last, RegionLast(x))
            if last
                at := last + 1
            else {
                at := hd[1] + 1
                while at < stop && Trim(l.lines[at], WS) = ""
                    at++
                if at < stop && RegExMatch(l.lines[at], HoursFenceRe) {
                    while at < stop && mask[at]
                        at++
                } else
                    at := hd[1] + 1
            }
        }
    }
    if !at && others.Length {
        last := 0
        for x in others
            last := Max(last, RegionLast(x))
        at := last + 1
    }
    if !at {
        n := l.Count
        while n > 0 && Trim(l.lines[n], WS) = ""
            n--
        add := []
        if n > 0
            add.Push("")
        if place.heading != ""
            add.Push("# " Trim(place.heading, WS))
        add.Push(o, c)
        l.Insert(n + 1, add)
        return FindRegion(l, dev)
    }
    add := [o, c]
    if at > 1 && Trim(l.lines[at - 1], WS) != "" {
        for x in others
            if x.close = at - 1 || x.end = at - 1 {
                add.InsertAt(1, "")
                break
            }
    }
    if at <= l.Count && Trim(l.lines[at], WS) != ""
        add.Push("")
    l.Insert(at, add)
    return FindRegion(l, dev)
}

; Where a missing end marker goes: after the region's last line that is ours.
CloseAt(l, r) {
    last := r.open
    i := r.open + 1
    while i <= r.end {
        t := l.lines[i]
        if Trim(t, WS) != "" {
            if ParseLine(t) || LooksLikeEntry(t) || RegExMatch(t, DayHeadRe)
                last := i
            else
                break
        }
        i++
    }
    return last + 1
}

; Where an entry starting at start goes among one day's lines.
Slot(l, from, upto, start) {
    at := from
    i := from
    while i <= upto {
        e := ParseLine(l.lines[i])
        if e && e.start <= start
            at := i + 1
        else if !e && Trim(l.lines[i], WS) != "" && LooksLikeEntry(l.lines[i])
            at := i + 1
        i++
    }
    return at
}

; Writes an entry into a device's region: replaces the line with its id, or
; adds it in start order (under its day heading in month and year files).
PutEntry(l, dev, date, e, place) {
    r := EnsureRegion(l, dev, place)
    line := FormatLine(e)
    for x in ParseDoc(l, place.dayHeadings ? "" : date).entries {
        if x.device == dev && x.id == e.id && (!place.dayHeadings || x.date = date) {
            l.lines[x.line] := line
            return
        }
    }
    if !place.dayHeadings {
        l.Insert(Slot(l, r.open + 1, r.end, e.start), [line])
        return
    }
    days := []
    i := r.open + 1
    while i <= r.end {
        if RegExMatch(l.lines[i], DayHeadRe, &m)
            days.Push({date: m[1], line: i})
        i++
    }
    k := 0
    for j, d in days
        if d.date = date {
            k := j
            break
        }
    if !k {
        after := ""
        for d in days
            if StrCompare(d.date, date) > 0 {
                after := d
                break
            }
        l.Insert(after ? after.line : r.end + 1, ["## " date, line])
        return
    }
    upto := k < days.Length ? days[k + 1].line - 1 : r.end
    l.Insert(Slot(l, days[k].line + 1, upto, e.start), [line])
}

; Removes the entry with this id (of dev, under date when given). Drops a day
; heading left empty.
RemoveEntry(l, id, dev := "", date := "") {
    for e in ParseDoc(l, "x").entries {
        if e.id == id && (dev = "" || e.device == dev) && (date = "" || e.date = date) {
            l.Remove(e.line)
            hd := e.line - 1
            if hd >= 1 && RegExMatch(l.lines[hd], DayHeadRe) {
                if hd + 1 > l.Count || RegExMatch(l.lines[hd + 1], DayHeadRe) || RegExMatch(l.lines[hd + 1], CloseRe) || RegExMatch(l.lines[hd + 1], OpenRe)
                    l.Remove(hd)
            }
            return true
        }
    }
    return false
}

ReplaceEntry(l, e, dayHeadings, date) {
    for x in ParseDoc(l, dayHeadings ? "" : date).entries {
        if x.id == e.id && x.device == e.device && (!dayHeadings || x.date = date) {
            l.lines[x.line] := FormatLine(e)
            return true
        }
    }
    return false
}

; ================================================================= safety

; The lines of a note that are not ours, in order (blank lines left out).
TheirLines(l) {
    ours := []
    loop l.Count
        ours.Push(false)
    for r in FindRegions(l) {
        ours[r.open] := true
        if r.close
            ours[r.close] := true
        i := r.open + 1
        while i <= r.end {
            t := l.lines[i]
            if ParseLine(t) || RegExMatch(t, DayHeadRe)
                ours[i] := true
            i++
        }
    }
    out := []
    for i, t in l.lines
        if !ours[i] && Trim(t, WS) != ""
            out.Push(i = 1 ? StripBom(t) : t)
    return out
}

; True when every line of old that is not ours is still in nx, in order.
KeepsTheirText(old, nx) {
    if old == nx
        return true
    theirs := TheirLines(NoteLines(old))
    lines := NoteLines(nx).lines
    j := 1
    for t in theirs {
        while j <= lines.Length && !((j = 1 ? StripBom(lines[j]) : lines[j]) == t)
            j++
        if j > lines.Length
            return false
        j++
    }
    return true
}

; ================================================================= settings

ModeName(m) => m = "month" ? "one file per month" : m = "year" ? "one file per year" : "daily notes"

YamlScalar(v) {
    v := Trim(v, WS)
    if RegExMatch(v, "^`"((?:[^`"\\]|\\.)*)`"", &m)
        return m[1]
    if RegExMatch(v, "^'((?:[^']|'')*)'", &m)
        return StrReplace(m[1], "''", "'")
    return Trim(RegExReplace(v, "\s+#.*$"), WS)
}

YamlBool(v, d) => v ~= "i)^(true|yes|on)$" ? true : v ~= "i)^(false|no|off)$" ? false : d

Cells(line) {
    t := Trim(line, WS)
    if SubStr(t, 1, 1) = "|"
        t := SubStr(t, 2)
    if SubStr(t, -1) = "|" && SubStr(t, -2) != "\|"
        t := SubStr(t, 1, -1)
    out := [], cur := "", i := 1
    while i <= StrLen(t) {
        ch := SubStr(t, i, 1)
        if ch = "\" && SubStr(t, i + 1, 1) = "|" {
            cur .= "|"
            i += 2
            continue
        }
        if ch = "|"
            out.Push(Trim(cur, WS)), cur := ""
        else
            cur .= ch
        i++
    }
    out.Push(Trim(cur, WS))
    return out
}

NormColour(c) {
    if !RegExMatch(Trim(c, WS), "i)^#?([0-9a-f]{6}|[0-9a-f]{3})$", &m)
        return ""
    hx := StrLower(m[1])
    if StrLen(hx) = 3
        hx := SubStr(hx, 1, 1) SubStr(hx, 1, 1) SubStr(hx, 2, 1) SubStr(hx, 2, 1) SubStr(hx, 3, 1) SubStr(hx, 3, 1)
    return hx
}

; The path table of ObsiTime.md: Path, Colour, Keywords, Old names, Archived.
ReadRows(l) {
    rows := []
    loop l.Count - 1 {
        i := A_Index
        if !RegExMatch(l.lines[i], "^\s*\|")
            continue
        cols := [], hasPath := false
        for c in Cells(l.lines[i]) {
            name := StrLower(c)
            col := name = "path" ? "path" : (name = "colour" || name = "color") ? "colour" : name = "keywords" ? "keywords" : name = "old names" ? "aliases" : name = "archived" ? "archived" : ""
            cols.Push(col)
            if col = "path"
                hasPath := true
        }
        if !hasPath || !RegExMatch(l.lines[i + 1], "^\s*\|?\s*:?-{2,}")
            continue
        seen := Map()
        j := i + 2
        while j <= l.Count && RegExMatch(l.lines[j], "^\s*\|") {
            row := {path: "", colour: "", keywords: [], aliases: [], archived: false}
            cs := Cells(l.lines[j])
            for ci, col in cols {
                v := ci <= cs.Length ? cs[ci] : ""
                switch col {
                    case "path": row.path := CleanPath(v)
                    case "colour": row.colour := NormColour(v)
                    case "keywords":
                        for kw in StrSplit(RegExReplace(v, "[\s,]+", " "), " ")
                            if kw != ""
                                row.keywords.Push(kw)
                    case "aliases":
                        for a in StrSplit(v, [",", ";"])
                            if CleanPath(a) != ""
                                row.aliases.Push(CleanPath(a))
                    case "archived": row.archived := RegExMatch(v, "i)^(yes|true|x|archived|" Chr(0x2713) ")$") > 0
                }
            }
            if row.path != "" && !seen.Has(StrLower(row.path)) {
                seen[StrLower(row.path)] := true
                rows.Push(row)
            }
            j++
        }
        return rows
    }
    return rows
}

; Reads ObsiTime.md: the settings that may change here (heading, list
; entries), the path table, and whether where entries go still matches the
; settings above. When it does not, Live.problem says so and nothing is written.
ReadSettings() {
    global Live
    fm := Map(), rows := []
    n := ReadNote(SharedPath)
    if n {
        l := NoteLines(n.text)
        rg := FmRange(l)
        if rg
            loop rg[2] - 2 {
                if RegExMatch(l.lines[A_Index + 1], "^([A-Za-z0-9_][\w\-.]*)\s*:(.*)$", &m)
                    fm[m[1]] := YamlScalar(m[2])
            }
        rows := ReadRows(l)
    }
    val(k, d := "") => fm.Has(k) ? fm[k] : d
    mode := val("storage", "daily-note")
    if !RegExMatch(mode, "^(daily-note|month|year)$")
        mode := "daily-note"
    folder := CleanFolder(val("folder", "Obsi/ObsiTime"))
    if folder = ""
        folder := "Obsi/ObsiTime"
    monthFmt := val("month-name", "YYYY-MM"), yearFmt := val("year-name", "YYYY")
    problem := ""
    again := " Save the .ahk file again from Hours settings."
    if !DirExist(VaultPath)
        problem := "Cannot find the vault at " VaultPath "."
    else if mode !== Storage
        problem := "Hours now keeps entries in " ModeName(mode) "." again
    else if mode = "daily-note" && ((val("daily-folder") != "" && CleanFolder(val("daily-folder")) !== DailyFolder) || (Trim(val("daily-format"), WS) != "" && Trim(val("daily-format"), WS) !== DailyFormat))
        problem := "Your daily note settings changed." again
    else if mode != "daily-note" && (folder !== LogFolder || (mode = "month" && (monthFmt = "" ? "YYYY-MM" : monthFmt) !== MonthName) || (mode = "year" && (yearFmt = "" ? "YYYY" : yearFmt) !== YearName))
        problem := "Where Hours keeps its files changed." again
    if problem = "" {
        try {
            if SourceFor(CheckDate).path !== CheckPath
                problem := "This window names notes differently from Hours (" CheckPath "), so it does not write."
        } catch as x {
            problem := x.Message
        }
    }
    hd := Trim(val("daily-heading", Heading), WS)
    Live.heading := hd = "" ? "Time" : hd
    Live.listEntries := YamlBool(val("list-entries"), n ? true : ListEntries)
    Live.rows := rows
    Live.aliases := Map(), Live.colours := Map(), Live.extras := Map(), Live.archived := Map()
    for r in rows {
        k := StrLower(r.path)
        for a in r.aliases
            Live.aliases[StrLower(a)] := r.path
        if r.colour != ""
            Live.colours[k] := r.colour
        if r.archived
            Live.archived[k] := true
        ex := []
        for w in r.keywords
            ex.Push(w)
        for a in r.aliases
            ex.Push(a)
        Live.extras[k] := ex
    }
    Live.problem := problem
}

; Old names count as the new one; a renamed parent carries its children.
ResolvePath(p) {
    cur := CleanPath(p)
    loop 8 {
        segs := StrSplit(cur, "/")
        hit := ""
        i := segs.Length
        while i > 0 {
            k := StrLower(JoinSegs(segs, 1, i))
            if Live.aliases.Has(k) {
                hit := Live.aliases[k] (i < segs.Length ? "/" JoinSegs(segs, i + 1, segs.Length) : "")
                break
            }
            i--
        }
        if hit = "" || KeyOf(hit) == KeyOf(cur)
            return cur
        cur := hit
    }
    return cur
}

JoinSegs(segs, a, b) {
    out := ""
    i := a
    while i <= b {
        out .= (i > a ? "/" : "") segs[i]
        i++
    }
    return out
}

; A path's colour: its own, else the nearest parent's, lighter per level.
ColourOf(p) {
    segs := StrSplit(CleanPath(p), "/")
    i := segs.Length
    while i > 0 {
        k := StrLower(JoinSegs(segs, 1, i))
        if Live.colours.Has(k)
            return i = segs.Length ? Live.colours[k] : Mix(Live.colours[k], "FFFFFF", Min(0.6, 0.18 * (segs.Length - i)))
        i--
    }
    return UI.Accent
}

; ================================================================= store

Place(dayHeadings) => {heading: dayHeadings ? "" : Live.heading, dayHeadings: dayHeadings, hidden: !Live.listEntries}

SourceFor(date) {
    if Storage = "month"
        return {path: LogFolder "/" FormatDate(date, MonthName) ".md", dayHeadings: true}
    if Storage = "year"
        return {path: LogFolder "/" FormatDate(date, YearName) ".md", dayHeadings: true}
    return {path: (DailyFolder != "" ? DailyFolder "/" : "") FormatDate(date, DailyFormat) ".md", dayHeadings: false}
}

WaitingEntries() {
    if Storage != "daily-note"
        return []
    n := ReadNote(WaitingPath)
    return n ? ParseDoc(NoteLines(n.text)).entries : []
}

; One date's entries: its own file, then the Waiting file (daily notes).
ReadDate(date, waiting) {
    src := SourceFor(date)
    out := []
    n := ReadNote(src.path)
    if n
        for e in ParseDoc(NoteLines(n.text), src.dayHeadings ? "" : date).entries
            if e.date = date
                out.Push(e)
    for e in waiting
        if e.date = date
            out.Push(e)
    return out
}

SortAfter(p, q) => p.a > q.a || (p.a = q.a && (p.e.end = "" ? 1 : 0) > (q.e.end = "" ? 1 : 0))

; Works out each entry's end: its own, the next start (any device), or now.
ResolveEnds(entries, nowPt) {
    base := nowPt.date
    for e in entries
        if StrCompare(e.date, base) < 0
            base := e.date
    list := []
    for e in entries
        list.Push({e: e, a: DaysBetween(base, e.date) * DAYMIN + e.start})
    i := 2
    while i <= list.Length {
        x := list[i], j := i - 1
        while j >= 1 && SortAfter(list[j], x)
            list[j + 1] := list[j], j--
        list[j + 1] := x
        i++
    }
    nowAbs := DaysBetween(base, nowPt.date) * DAYMIN + nowPt.minute
    out := []
    for k, item in list {
        e := item.e, a := item.a, isRun := false
        if e.end != ""
            upto := e.end
        else {
            nxt := ""
            m := k + 1
            while m <= list.Length {
                if list[m].a > a {
                    nxt := list[m]
                    break
                }
                m++
            }
            if nxt
                upto := nxt.a - a + e.start
            else
                isRun := true, upto := nowAbs >= a ? nowAbs - a + e.start : e.start
        }
        e.shown := ResolvePath(e.path), e.upto := upto, e.running := isRun, e.mins := Max(0, upto - e.start)
        out.Push(e)
    }
    return out
}

RecentEnds(nowPt) {
    waiting := WaitingEntries()
    all := []
    loop 3 {
        d := AddDays(nowPt.date, A_Index - 3)
        for e in ReadDate(d, waiting)
            all.Push(e)
    }
    return ResolveEnds(all, nowPt)
}

FindRunning() {
    cur := ""
    for e in RecentEnds(NowPoint())
        if e.running
            cur := e
    return cur
}

Locate(date, id) {
    srcs := [SourceFor(date)]
    if Storage = "daily-note"
        srcs.Push({path: WaitingPath, dayHeadings: true})
    for src in srcs {
        n := ReadNote(src.path)
        if !n
            continue
        for e in ParseDoc(NoteLines(n.text), src.dayHeadings ? "" : date).entries
            if e.id == id && e.date = date
                return {src: src, entry: e}
    }
    return ""
}

NewLogFile(date) => Storage = "month" ? "---`ntags: [hours-log]`nmonth: " SubStr(date, 1, 7) "`n---`n" : "---`ntags: [hours-log]`nyear: " SubStr(date, 1, 4) "`n---`n"

; Where a date's entries are written: its file, or the Waiting file when the
; daily note is not there yet (Hours moves them in when the note is made).
WriteTarget(date) {
    src := SourceFor(date)
    if Storage != "daily-note" {
        CreateNote(src.path, NewLogFile(date))
        return src
    }
    if HasFile(src.path)
        return src
    CreateNote(WaitingPath, "---`ntags: [hours-log]`n---`n")
    return {path: WaitingPath, dayHeadings: true}
}

PutIn(t, date, e, place) {
    l := NoteLines(t)
    PutEntry(l, Device, date, e, place)
    return l.Text()
}

; Writes an entry; a daily note that cannot take it safely sends it to the
; Waiting file instead, so a tap is never lost.
WriteEntry(src, date, e) {
    put(s) => ProcessNote(s.path, (t) => PutIn(t, date, e, Place(s.dayHeadings)))
    try {
        put(src)
        return src
    } catch UnsafeWrite, ChangedWhileWriting as x {
        if src.dayHeadings || src.path = WaitingPath
            throw x
        w := {path: WaitingPath, dayHeadings: true}
        CreateNote(WaitingPath, "---`ntags: [hours-log]`n---`n")
        put(w)
        return w
    }
}

RemoveIn(t, id, dev, date) {
    l := NoteLines(t)
    RemoveEntry(l, id, dev, date)
    return l.Text()
}

ReplaceIn(t, e, dayHeadings, date) {
    l := NoteLines(t)
    ReplaceEntry(l, e, dayHeadings, date)
    return l.Text()
}

; Writes the end on a running entry. A run under a minute is removed (a mis-tap).
Finish(cur, whenPt) {
    endMin := DaysBetween(cur.date, whenPt.date) * DAYMIN + whenPt.minute
    loc := Locate(cur.date, cur.id)
    if !loc
        return ""
    dh := loc.src.dayHeadings
    if endMin <= cur.start {
        ProcessNote(loc.src.path, (t) => RemoveIn(t, cur.id, cur.device, dh ? cur.date : ""))
        return ""
    }
    e := loc.entry
    nx := {id: e.id, start: e.start, end: endMin, path: e.path, rating: e.rating, note: e.note, hasId: true, device: e.device}
    ProcessNote(loc.src.path, (t) => ReplaceIn(t, nx, dh, cur.date))
    return {shown: cur.shown, mins: endMin - cur.start}
}

; Starts a path (ago minutes back). Ends this device's running entry at that
; moment; another device's is closed by this start without touching its lines.
StoreStart(path, ago := 0) {
    p := CleanPath(path)
    if p = ""
        throw Error("Type a path to start.")
    nowPt := NowPoint()
    whenPt := TsPoint(ago > 0 ? DateAdd(NowTs(), -ago, "Minutes") : NowTs())
    ends := RecentEnds(nowPt)
    cur := ""
    for e in ends
        if e.running
            cur := e
    ; never before what came last
    nowRel := DaysBetween(whenPt.date, nowPt.date) * DAYMIN + nowPt.minute
    lo := ""
    for e in ends {
        r0 := DaysBetween(whenPt.date, e.date) * DAYMIN
        v := e.running ? r0 + e.start + (e.device == Device ? 0 : 1) : Min(r0 + e.upto, nowRel)
        lo := lo = "" ? v : Max(lo, v)
    }
    if lo != "" && whenPt.minute < lo
        whenPt := {date: AddDays(whenPt.date, Floor(lo / DAYMIN)), minute: Mod(Mod(lo, DAYMIN) + DAYMIN, DAYMIN)}
    ended := ""
    if cur && cur.device == Device
        ended := Finish(cur, whenPt)
    entry := {id: NewId(), start: whenPt.minute, end: "", path: p, rating: "", note: "", hasId: true}
    WriteEntry(WriteTarget(whenPt.date), whenPt.date, entry)
    return {entry: entry, date: whenPt.date, ended: ended}
}

; Stops what runs (on any device). Returns the ended entry ({removed} when it
; ran under a minute and so was taken out), or "" when nothing ran.
StoreStop() {
    nowPt := NowPoint()
    cur := ""
    for e in RecentEnds(nowPt)
        if e.running
            cur := e
    if !cur
        return ""
    r := Finish(cur, nowPt)
    return r ? r : {shown: cur.shown, mins: 0, removed: true}
}

; Recent paths, most likely first: how often each was started near this hour
; over the last 14 days, then how recently (as Hours' picker does).
Recents(limit := 8) {
    global SeenPaths
    nowPt := NowPoint()
    waiting := WaitingEntries()
    all := []
    loop 16 {
        d := AddDays(nowPt.date, A_Index - 15)
        for e in ReadDate(d, waiting)
            all.Push(e)
    }
    score := Map(), order := [], seen := Map()
    SeenPaths := []
    for e in ResolveEnds(all, nowPt) {
        age := DaysBetween(e.date, nowPt.date)
        if age < 0 || age > 13
            continue
        k := StrLower(e.shown)
        if !seen.Has(k)
            seen[k] := true, SeenPaths.Push(e.shown)
        if Live.archived.Has(k)
            continue
        diff := Abs(e.start - nowPt.minute)
        if !score.Has(k)
            score[k] := {path: e.shown, n: 0, last: 1e9}, order.Push(k)
        s := score[k]
        s.n += (diff <= 90 || diff >= DAYMIN - 90) ? 3 : 1
        s.last := Min(s.last, age * DAYMIN + (DAYMIN - e.start))
    }
    list := []
    for k in order
        list.Push(score[k])
    i := 2
    while i <= list.Length {
        x := list[i], j := i - 1
        while j >= 1 && (list[j].n < x.n || (list[j].n = x.n && list[j].last > x.last))
            list[j + 1] := list[j], j--
        list[j + 1] := x
        i++
    }
    out := []
    for s in list {
        if out.Length >= limit
            break
        out.Push(s.path)
    }
    return out
}

; ================================================================= matching

WordScore(q, seg) {
    s := StrLower(seg)
    if q = ""
        return 1
    if s == q
        return 10
    if SubStr(s, 1, StrLen(q)) == q
        return 8
    for w in StrSplit(s, [" ", "`t", "_", "-"])
        if w != "" && SubStr(w, 1, StrLen(q)) == q
            return 6
    if InStr(s, q, true)
        return 4
    i := 1
    loop parse s {
        if i <= StrLen(q) && A_LoopField == SubStr(q, i, 1)
            i++
    }
    return i > StrLen(q) ? 2 : 0
}

MatchWalk(words, segs, wi, si, acc, &best) {
    if wi > words.Length {
        best := Max(best, acc - (segs.Length - si + 1) * 0.5)
        return
    }
    j := si
    while j <= segs.Length {
        sc := WordScore(words[wi], segs[j])
        if sc > 0
            MatchWalk(words, segs, wi + 1, j + 1, acc + sc - (j - si) * 0.25, &best)
        j++
    }
}

; Fuzzy per segment: "sch/ma" and "math hw" both find School/Math/Homework.
MatchPath(query, path, extra) {
    words := []
    for w in StrSplit(StrLower(query), [" ", "/", "`t"])
        if w != ""
            words.Push(w)
    if !words.Length
        return 1
    best := 0
    MatchWalk(words, StrSplit(CleanPath(path), "/"), 1, 1, 0, &best)
    if best > 0
        return best
    if !extra.Length
        return 0
    for w in words {
        hit := false
        for x in extra
            if WordScore(w, x) >= 4 {
                hit := true
                break
            }
        if !hit
            return 0
    }
    return 3
}

Favs() {
    out := []
    for f in StrSplit(Favourites, ",")
        if CleanPath(f) != ""
            out.Push(CleanPath(f))
    return out
}

; The rows to show: favourites, then recents, then your other paths; or the
; best matches for what is typed, with "Start <typed>" for a new path.
BuildItems(query) {
    items := [], have := Map()
    q := Trim(query, WS), ago := 0
    if RegExMatch(q, "^(.*?)\s+-(\d{1,3})\s*m?$", &am)
        q := am[1], ago := Integer(am[2])
    add(p, kind) {
        k := StrLower(p)
        if have.Has(k) || Live.archived.Has(k)
            return
        have[k] := true
        items.Push({path: p, kind: kind, ago: ago})
    }
    if q = "" {
        if CurRun
            have[StrLower(CurRun.shown)] := true      ; what runs now is not offered again
        for p in Favs()
            add(p, "fav")
        for p in RecentList
            add(p, "recent")
        for r in Live.rows
            add(r.path, "path")
        for p in SeenPaths
            add(p, "path")
        while items.Length > RowCount
            items.Pop()
        return items
    }
    cands := []
    for src in [Favs(), RecentList, SeenPaths] {
        for p in src {
            segs := StrSplit(p, "/")
            loop segs.Length
                cands.Push(JoinSegs(segs, 1, A_Index))
        }
    }
    for r in Live.rows
        cands.Push(r.path)
    rank := Map()
    for i, p in RecentList
        rank[StrLower(p)] := i
    scored := [], seen := Map()
    for p in cands {
        k := StrLower(p)
        if seen.Has(k) || Live.archived.Has(k)
            continue
        seen[k] := true
        sc := MatchPath(q, p, Live.extras.Has(k) ? Live.extras[k] : [])
        if sc > 0
            scored.Push({path: p, sc: sc, rk: rank.Has(k) ? rank[k] : 1e6})
    }
    i := 2
    while i <= scored.Length {
        x := scored[i], j := i - 1
        while j >= 1 && (scored[j].sc < x.sc || (scored[j].sc = x.sc && (scored[j].rk > x.rk || (scored[j].rk = x.rk && StrLen(scored[j].path) > StrLen(x.path)))))
            scored[j + 1] := scored[j], j--
        scored[j + 1] := x
        i++
    }
    typed := CleanPath(q)
    isNew := typed != "" && !seen.Has(StrLower(typed)) && KeyOf(ResolvePath(typed)) == KeyOf(typed)
    for s in scored {
        if items.Length >= RowCount - (isNew ? 1 : 0)
            break
        add(s.path, "match")
    }
    if isNew
        items.Push({path: typed, kind: "new", ago: ago})
    return items
}

; ================================================================= window

BuildGui() {
    global G, PathTxt, ClockTxt, StopBtn, Search, StatusTxt, RowBtns
    G := Gui("+AlwaysOnTop -Caption +ToolWindow", "Hours switcher")
    G.BackColor := UI.Bg
    G.MarginX := 0, G.MarginY := 0
    G.SetFont("s9 w400 c" UI.Muted, "Segoe UI")
    G.Add("Text", "x16 y10 w200 h18 +0x200", "Hours")
    G.SetFont("s8 w400 c" UI.Muted, "Segoe MDL2 Assets")
    hide := G.Add("Text", "x266 y6 w26 h24 Center +0x200 +0x100", Chr(0xE711))
    hide.OnEvent("Click", (*) => HideWin())
    G.SetFont("s12 w600 c" UI.Text, "Segoe UI")
    PathTxt := G.Add("Text", "x16 y30 w268 h26 +0x200 +0x4000", "")
    G.SetFont("s20 w400 c" UI.Text, "Segoe UI")
    ClockTxt := G.Add("Text", "x16 y58 w170 h40 +0x200", "")
    G.SetFont("s10 w600 c" UI.Text, "Segoe UI")
    StopBtn := OwnerButton(G, "x192 y60 w100 h38", "Stop", "accent")
    StopBtn.OnEvent("Click", (*) => DoStop())
    G.SetFont("s10 w400 c" UI.Text, "Segoe UI")
    Search := InputLine(G, "x16 y106 w268", "", 32)
    SendMessage(0x1501, 1, StrPtr("Start a path, like School/Math"), Search)   ; EM_SETCUEBANNER
    Search.OnEvent("Change", (*) => (SetStatus(""), FillRows()))
    G.SetFont("s9 w400 c" UI.Muted, "Segoe UI")
    StatusTxt := G.Add("Text", "x16 y142 w268 h34 Hidden", "")
    G.SetFont("s10 w400 c" UI.Text, "Segoe UI")
    RowBtns := []
    loop RowCount {
        idx := A_Index
        b := RowButton(G, "x10 y" (RowTop() + (idx - 1) * 32) " w280 h32")
        b.OnEvent("Click", RowClick.Bind(idx))
        RowBtns.Push(b)
    }
    DllCall("dwmapi\DwmSetWindowAttribute", "Ptr", G.Hwnd, "Int", 33, "Int*", 2, "Int", 4)            ; rounded corners
    try DllCall("dwmapi\DwmSetWindowAttribute", "Ptr", G.Hwnd, "Int", 34, "UInt*", BGR(UI.Border), "Int", 4)   ; border colour
}

RowClick(idx, *) {
    global SelRow
    SelRow := idx
    StartSel()
}

; The rows sit right under the search box, or under the message line when there is one.
RowTop() => IsObject(StatusTxt) && StatusTxt.Value != "" ? 178 : 146
WinHeight() => RowTop() + Max(RowItems.Length, 1) * 32 + 10

Layout() {
    StatusTxt.Visible := StatusTxt.Value != ""
    top := RowTop()
    for i, b in RowBtns
        b.Move(10, top + (i - 1) * 32)
    ResizeWin()
}

ResizeWin() {
    if !DllCall("IsWindowVisible", "Ptr", G.Hwnd) || ShotMode
        return
    WinGetPos(, , , &hh, "ahk_id " G.Hwnd)
    if Abs(hh - Round(WinHeight() * A_ScreenDPI / 96)) > 2
        G.Show("NoActivate w300 h" WinHeight())
}

ShowWin(activate) {
    global ShownByKey
    if Live.problem != "" || !activate
        ShownByKey := false
    x := "", y := ""
    if ShotMode
        pos := "x12000 y40"
    else {
        x := IniRead(IniFile, "window", "x", ""), y := IniRead(IniFile, "window", "y", "")
        if x = "" || y = "" || !OnScreen(Integer(x), Integer(y)) {
            MonitorGetWorkArea(MonitorGetPrimary(), &wl, &wt, &wr, &wb)
            x := wr - Round(300 * A_ScreenDPI / 96) - 24, y := wt + 24
        }
        pos := "x" x " y" y
    }
    G.Show(pos " w300 h" WinHeight() (activate && !ShotMode ? "" : " NoActivate"))
    if activate && !ShotMode {
        Search.Focus()
        SendMessage(0xB1, 0, -1, Search)   ; EM_SETSEL: all
    }
    SetTimer Tick, 1000
}

OnScreen(x, y) {
    loop MonitorGetCount() {
        MonitorGetWorkArea(A_Index, &l, &t, &r, &b)
        if x >= l - 50 && x < r - 50 && y >= t - 10 && y < b - 50
            return true
    }
    return false
}

HideWin() {
    global ShownByKey
    ShownByKey := false
    G.Hide()
    SetTimer Tick, 0
}

ToggleWin() {
    global ShownByKey
    visible := DllCall("IsWindowVisible", "Ptr", G.Hwnd)
    if visible && WinActive("ahk_id " G.Hwnd) {
        HideWin()
        return
    }
    if !visible {
        RefreshAll()
        ShowWin(true)
        ShownByKey := true
        return
    }
    WinActivate "ahk_id " G.Hwnd
    Search.Focus()
    SendMessage(0xB1, 0, -1, Search)
}

EscapeKey() {
    if Search.Value != "" {
        Search.Value := ""
        FillRows()
    } else
        HideWin()
}

OnDrag(wParam, lParam, msg, hwnd) {
    if IsObject(G) && hwnd = G.Hwnd
        PostMessage(0xA1, 2, , , "ahk_id " G.Hwnd)      ; WM_NCLBUTTONDOWN on the caption
}

OnMoved(wParam, lParam, msg, hwnd) {
    if !IsObject(G) || hwnd != G.Hwnd || ShotMode
        return
    WinGetPos(&x, &y, , , "ahk_id " G.Hwnd)
    IniWrite x, IniFile, "window", "x"
    IniWrite y, IniFile, "window", "y"
}

SetStatus(text, isError := false) {
    StatusTxt.SetFont("c" (isError ? UI.Error : UI.Muted))
    StatusTxt.Value := text
    Layout()
}

; Reads everything again: settings, what runs, recents.
RefreshAll() {
    global CurRun, RecentList, Stamps
    try {
        ReadSettings()
        Stamps := WatchStamps()
        if Live.problem != "" {
            CurRun := ""
            RecentList := []
        } else {
            CurRun := FindRunning()
            RecentList := Recents(8)
        }
    } catch as x {
        Live.problem := x.Message
    }
    if !Headless {
        DrawTop()
        FillRows()
        if Live.problem != ""
            SetStatus(Live.problem, true)
    }
}

WatchStamps() {
    s := FileStamp(VaultFile(SharedPath)) "|" FileStamp(VaultFile(WaitingPath))
    if Live.problem = "" {
        today := NowPoint().date
        loop 3
            s .= "|" FileStamp(VaultFile(SourceFor(AddDays(today, 1 - A_Index)).path))
    }
    return s
}

Tick() {
    global TickCount
    TickCount++
    try {
        if Mod(TickCount, 3) = 0 && WatchStamps() !== Stamps
            RefreshAll()
        else
            DrawClock()
    }
}

DrawTop() {
    if Live.problem != "" {
        PathTxt.Value := "Cannot track from here"
        ClockTxt.Value := ""
        StopBtn.Enabled := false
        Search.Enabled := false
        return
    }
    Search.Enabled := true
    if CurRun {
        PathTxt.Value := CurRun.shown
        StopBtn.Enabled := true
    } else {
        PathTxt.Value := "Nothing runs now"
        StopBtn.Enabled := false
    }
    DrawClock()
}

DrawClock() {
    if !CurRun {
        if ClockTxt.Value != ""
            ClockTxt.Value := ""
        return
    }
    if LocalStart.id == CurRun.id && LocalStart.tick
        sec := (A_TickCount - LocalStart.tick) // 1000
    else
        sec := DateDiff(A_Now, DateTs(CurRun.date, CurRun.start), "Seconds")
    t := ClockText(sec)
    if ClockTxt.Value !== t
        ClockTxt.Value := t
}

FillRows() {
    global RowItems, SelRow
    RowItems := Live.problem != "" ? [] : BuildItems(Search.Value)
    SelRow := 1
    for i, b in RowBtns {
        st := OwnerBtns[b.Hwnd]
        if i <= RowItems.Length {
            it := RowItems[i]
            st.text := it.kind = "new" ? "Start " it.path : it.path
            st.dot := it.kind = "new" ? "" : ColourOf(it.path)
            st.aux := it.ago ? it.ago " min ago" : it.kind = "new" ? "new" : it.kind = "fav" ? Chr(0x2605) : ""
            st.sel := i = SelRow
            b.Visible := true
            DllCall("InvalidateRect", "Ptr", b.Hwnd, "Ptr", 0, "Int", false)
        } else
            b.Visible := false
    }
    if Live.problem = "" && !RowItems.Length && StatusTxt.Value = ""
        SetStatus("Type a path to start it.")
    ResizeWin()
}

MoveSel(d) {
    global SelRow
    if !RowItems.Length
        return
    SelRow := Mod(SelRow - 1 + d + RowItems.Length, RowItems.Length) + 1
    for i, b in RowBtns {
        if i > RowItems.Length
            break
        OwnerBtns[b.Hwnd].sel := i = SelRow
        DllCall("InvalidateRect", "Ptr", b.Hwnd, "Ptr", 0, "Int", false)
    }
}

StartSel() {
    if SelRow >= 1 && SelRow <= RowItems.Length {
        it := RowItems[SelRow]
        DoStart(it.path, it.ago)
    } else if Trim(Search.Value, WS) != ""
        DoStart(Search.Value, 0)
}

DoStart(path, ago) {
    global LocalStart
    if Live.problem != ""
        return
    msg := "", isErr := false
    try {
        r := StoreStart(path, ago)
        LocalStart := {id: r.entry.id, tick: ago ? 0 : A_TickCount}
        if r.ended
            msg := "Stopped " r.ended.shown " after " Duration(r.ended.mins) "."
    } catch as x {
        msg := x.Message, isErr := true
    }
    Search.Value := ""
    RefreshAll()
    SetStatus(msg, isErr)
    if ShownByKey && !isErr
        HideWin()
}

DoStop() {
    if Live.problem != ""
        return
    msg := "", isErr := false
    try {
        r := StoreStop()
        msg := !r ? "Nothing runs now." : r.HasOwnProp("removed") ? "Took out " r.shown ": it ran under a minute." : "Stopped " r.shown " after " Duration(r.mins) "."
    } catch as x {
        msg := x.Message, isErr := true
    }
    RefreshAll()
    SetStatus(msg, isErr)
}

SetupTray() {
    A_IconTip := "Hours switcher"
    A_TrayMenu.Delete()
    A_TrayMenu.Add("Hours switcher", (*) => 0)
    A_TrayMenu.Disable("Hours switcher")
    A_TrayMenu.Add("Show", (*) => (RefreshAll(), ShowWin(true)))
    A_TrayMenu.Add("Start with Windows", ToggleStartup)
    A_TrayMenu.Add()
    A_TrayMenu.Add("Exit", (*) => ExitApp())
    A_TrayMenu.Default := "Show"
    A_TrayMenu.ClickCount := 1
    if FileExist(StartupLink)
        A_TrayMenu.Check("Start with Windows")
}

ToggleStartup(*) {
    if FileExist(StartupLink) {
        FileDelete StartupLink
        A_TrayMenu.Uncheck("Start with Windows")
    } else {
        FileCreateShortcut A_ScriptFullPath, StartupLink, A_ScriptDir
        A_TrayMenu.Check("Start with Windows")
    }
}

; ================================================================= theme
; From the AHK dark dialog kit (FilenameGen, QuickNote): Windows 11 greys,
; your Windows accent on the main button, painted buttons and input box.

EnableDarkMode() {
    try {
        ux := DllCall("GetModuleHandle", "Str", "uxtheme", "Ptr")
        if !ux
            ux := DllCall("LoadLibrary", "Str", "uxtheme", "Ptr")
        DllCall(DllCall("GetProcAddress", "Ptr", ux, "Ptr", 135, "Ptr"), "Int", 2)
        DllCall(DllCall("GetProcAddress", "Ptr", ux, "Ptr", 136, "Ptr"))
    }
}

AccentColor(fallback := "60CDFF") {
    try {
        pal := RegRead("HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\Accent", "AccentPalette")
        return SubStr(pal, 9, 6)
    }
    return fallback
}

Mix(a, b, t) {
    out := ""
    loop 3 {
        x := Integer("0x" SubStr(a, A_Index * 2 - 1, 2)), y := Integer("0x" SubStr(b, A_Index * 2 - 1, 2))
        out .= Format("{:02X}", Round(x + (y - x) * t))
    }
    return out
}

BGR(hex) {
    n := Integer("0x" hex)
    return ((n & 0xFF) << 16) | (n & 0xFF00) | ((n >> 16) & 0xFF)
}

FontHeight(hwnd) {
    hdc := DllCall("GetDC", "Ptr", hwnd, "Ptr")
    old := DllCall("SelectObject", "Ptr", hdc, "Ptr", SendMessage(0x31, 0, 0, , "ahk_id " hwnd), "Ptr")
    tm := Buffer(60, 0)
    DllCall("GetTextMetricsW", "Ptr", hdc, "Ptr", tm)
    DllCall("SelectObject", "Ptr", hdc, "Ptr", old)
    DllCall("ReleaseDC", "Ptr", hwnd, "Ptr", hdc)
    return NumGet(tm, 0, "Int")
}

AddBox(g, opt) {
    b := g.Add("Text", opt " +0x4000000")
    DllCall("SetWindowLongPtr", "Ptr", b.Hwnd, "Int", -16
        , "Ptr", (DllCall("GetWindowLongPtr", "Ptr", b.Hwnd, "Int", -16, "Ptr") & ~0x1F) | 0xD, "Ptr")   ; SS_OWNERDRAW
    DllCall("SetWindowPos", "Ptr", b.Hwnd, "Ptr", 1, "Int", 0, "Int", 0, "Int", 0, "Int", 0, "UInt", 0x13)
    OwnerBoxes[b.Hwnd] := {fill: UI.Bg, border: UI.Border, focus: false, bg: UI.Bg}
    return b
}

InputLine(g, opt, text := "", hh := 30) {
    b := AddBox(g, opt " h" hh)
    b.GetPos(&x, &y, &bw, &bh)
    e := g.Add("Edit", "x" (x + 8) " y" y " w" (bw - 16) " h" bh " -E0x200 r1 Background" UI.Bg, text)
    lineH := FontHeight(e.Hwnd) / (A_ScreenDPI / 96)
    e.Move(, y + Round((bh - lineH) / 2), , Round(lineH) + 1)
    e.OnEvent("Focus", (*) => BoxFocus(b, true))
    e.OnEvent("LoseFocus", (*) => BoxFocus(b, false))
    return e
}

BoxFocus(b, on) {
    if !OwnerBoxes.Has(b.Hwnd)
        return
    OwnerBoxes[b.Hwnd].focus := on
    DllCall("InvalidateRect", "Ptr", b.Hwnd, "Ptr", 0, "Int", false)
}

OwnerButton(g, opt, label, kind := "") {
    b := g.Add("Button", opt, label)
    SendMessage(0xF4, 0xB, 1, b)   ; BM_SETSTYLE BS_OWNERDRAW
    st := {text: label, isHot: false, bg: UI.Bg, row: false}
    if kind = "accent"
        st.fill := UI.Accent, st.hot := UI.AccentHot, st.down := UI.AccentDown, st.border := "", st.fg := UI.AccentText
    else
        st.fill := UI.Btn, st.hot := UI.BtnHot, st.down := UI.BtnDown, st.border := UI.Border, st.fg := UI.Text
    OwnerBtns[b.Hwnd] := st
    return b
}

; A list row: a flat button with a colour dot, the path, and a note on the right.
RowButton(g, opt) {
    b := g.Add("Button", opt " -Tabstop", "")
    SendMessage(0xF4, 0xB, 1, b)
    OwnerBtns[b.Hwnd] := {text: "", isHot: false, bg: UI.Bg, row: true, sel: false, dot: "", aux: ""}
    return b
}

OnOwnerDraw(wParam, lParam, msg, hwnd) {
    h := NumGet(lParam, 24, "Ptr")
    if OwnerBtns.Has(h)
        return OwnerBtns[h].row ? DrawRow(lParam, h, OwnerBtns[h]) : DrawButton(lParam, h, OwnerBtns[h])
    if OwnerBoxes.Has(h)
        return DrawBox(lParam, OwnerBoxes[h])
}

RoundBox(dc, l, t, r, b, d, fill, border) {
    pen := DllCall("CreatePen", "Int", 0, "Int", 1, "UInt", BGR(border != "" ? border : fill), "Ptr")
    br := DllCall("CreateSolidBrush", "UInt", BGR(fill), "Ptr")
    op := DllCall("SelectObject", "Ptr", dc, "Ptr", pen, "Ptr"), ob := DllCall("SelectObject", "Ptr", dc, "Ptr", br, "Ptr")
    DllCall("RoundRect", "Ptr", dc, "Int", l, "Int", t, "Int", r, "Int", b, "Int", d, "Int", d)
    DllCall("SelectObject", "Ptr", dc, "Ptr", op), DllCall("SelectObject", "Ptr", dc, "Ptr", ob)
    DllCall("DeleteObject", "Ptr", pen), DllCall("DeleteObject", "Ptr", br)
}

FillColor(dc, rc, color) {
    br := DllCall("CreateSolidBrush", "UInt", BGR(color), "Ptr")
    DllCall("FillRect", "Ptr", dc, "Ptr", rc, "Ptr", br)
    DllCall("DeleteObject", "Ptr", br)
}

DrawBox(lParam, st) {
    dc := NumGet(lParam, 32, "Ptr"), rc := lParam + 40
    l := NumGet(rc, 0, "Int"), t := NumGet(rc, 4, "Int"), r := NumGet(rc, 8, "Int"), b := NumGet(rc, 12, "Int")
    FillColor(dc, rc, st.bg)
    RoundBox(dc, l, t, r, b, Round(8 * A_ScreenDPI / 96), st.fill, st.focus ? UI.Accent : st.border)
    return true
}

DrawButton(lParam, h, b) {
    dc := NumGet(lParam, 32, "Ptr")
    rc := Buffer(16)
    DllCall("RtlMoveMemory", "Ptr", rc, "Ptr", lParam + 40, "Ptr", 16)
    l := NumGet(rc, 0, "Int"), t := NumGet(rc, 4, "Int"), r := NumGet(rc, 8, "Int"), btm := NumGet(rc, 12, "Int")
    state := NumGet(lParam, 16, "UInt")
    s := A_ScreenDPI / 96
    ring := Round(4 * s), d := Round(8 * s)
    FillColor(dc, rc, b.bg)
    off := state & 0x4                                   ; ODS_DISABLED
    fill := off ? UI.Btn : (state & 0x1) ? b.down : (b.isHot ? b.hot : b.fill)
    RoundBox(dc, l + ring, t + ring, r - ring, btm - ring, d, fill, off ? "" : b.border)
    DllCall("SetBkMode", "Ptr", dc, "Int", 1)
    DllCall("SetTextColor", "Ptr", dc, "UInt", BGR(off ? UI.Muted : b.fg))
    of := DllCall("SelectObject", "Ptr", dc, "Ptr", SendMessage(0x31, 0, 0, , "ahk_id " h), "Ptr")
    DllCall("DrawTextW", "Ptr", dc, "Str", b.text, "Int", -1, "Ptr", rc, "UInt", 0x25)
    DllCall("SelectObject", "Ptr", dc, "Ptr", of)
    if (state & 0x10) && !(state & 0x200) {
        pen := DllCall("CreatePen", "Int", 0, "Int", Round(2 * s), "UInt", 0xFFFFFF, "Ptr")
        op := DllCall("SelectObject", "Ptr", dc, "Ptr", pen, "Ptr")
        ob := DllCall("SelectObject", "Ptr", dc, "Ptr", DllCall("GetStockObject", "Int", 5, "Ptr"), "Ptr")
        o := Round(1.5 * s)
        DllCall("RoundRect", "Ptr", dc, "Int", l + o, "Int", t + o, "Int", r - o + 1, "Int", btm - o + 1, "Int", d + ring, "Int", d + ring)
        DllCall("SelectObject", "Ptr", dc, "Ptr", op), DllCall("SelectObject", "Ptr", dc, "Ptr", ob)
        DllCall("DeleteObject", "Ptr", pen)
    }
    return true
}

DrawRow(lParam, h, b) {
    dc := NumGet(lParam, 32, "Ptr")
    rc := Buffer(16)
    DllCall("RtlMoveMemory", "Ptr", rc, "Ptr", lParam + 40, "Ptr", 16)
    l := NumGet(rc, 0, "Int"), t := NumGet(rc, 4, "Int"), r := NumGet(rc, 8, "Int"), btm := NumGet(rc, 12, "Int")
    state := NumGet(lParam, 16, "UInt")
    s := A_ScreenDPI / 96
    FillColor(dc, rc, b.bg)
    inX := Round(4 * s), inY := Round(2 * s)
    if b.sel || b.isHot || (state & 0x1)
        RoundBox(dc, l + inX, t + inY, r - inX, btm - inY, Round(8 * s), b.sel ? UI.RowSel : UI.RowHot, "")
    if b.sel {
        bar := Buffer(16)
        NumPut("Int", l + inX, "Int", t + Round(9 * s), "Int", l + inX + Round(3 * s), "Int", btm - Round(9 * s), bar)
        FillColor(dc, bar, UI.Accent)
    }
    textL := l + Round(16 * s)
    if b.dot != "" {
        dd := Round(8 * s), cy := (t + btm) // 2
        pen := DllCall("CreatePen", "Int", 0, "Int", 1, "UInt", BGR(b.dot), "Ptr")
        br := DllCall("CreateSolidBrush", "UInt", BGR(b.dot), "Ptr")
        op := DllCall("SelectObject", "Ptr", dc, "Ptr", pen, "Ptr"), ob := DllCall("SelectObject", "Ptr", dc, "Ptr", br, "Ptr")
        DllCall("Ellipse", "Ptr", dc, "Int", textL, "Int", cy - dd // 2, "Int", textL + dd, "Int", cy - dd // 2 + dd)
        DllCall("SelectObject", "Ptr", dc, "Ptr", op), DllCall("SelectObject", "Ptr", dc, "Ptr", ob)
        DllCall("DeleteObject", "Ptr", pen), DllCall("DeleteObject", "Ptr", br)
        textL += dd + Round(10 * s)
    }
    DllCall("SetBkMode", "Ptr", dc, "Int", 1)
    of := DllCall("SelectObject", "Ptr", dc, "Ptr", SendMessage(0x31, 0, 0, , "ahk_id " h), "Ptr")
    auxW := 0
    if b.aux != "" {
        auxW := Round((StrLen(b.aux) * 7 + 8) * s)
        ra := Buffer(16)
        NumPut("Int", r - Round(12 * s) - auxW, "Int", t, "Int", r - Round(12 * s), "Int", btm, ra)
        DllCall("SetTextColor", "Ptr", dc, "UInt", BGR(UI.Muted))
        DllCall("DrawTextW", "Ptr", dc, "Str", b.aux, "Int", -1, "Ptr", ra, "UInt", 0x2 | 0x4 | 0x20 | 0x800)
    }
    rt := Buffer(16)
    NumPut("Int", textL, "Int", t, "Int", r - Round(12 * s) - auxW - Round(6 * s), "Int", btm, rt)
    DllCall("SetTextColor", "Ptr", dc, "UInt", BGR(UI.Text))
    DllCall("DrawTextW", "Ptr", dc, "Str", b.text, "Int", -1, "Ptr", rt, "UInt", 0x4 | 0x20 | 0x800 | 0x8000)
    DllCall("SelectObject", "Ptr", dc, "Ptr", of)
    return true
}

OnHover(wParam, lParam, msg, hwnd) {
    static last := 0
    if msg = 0x2A3 {
        SetHot(hwnd, false)
        if hwnd = last
            last := 0
        return
    }
    if hwnd = last
        return
    SetHot(last, false)
    last := hwnd
    if OwnerBtns.Has(hwnd) {
        SetHot(hwnd, true)
        tme := Buffer(24, 0)
        NumPut("UInt", 24, "UInt", 2, tme, 0), NumPut("Ptr", hwnd, tme, 8)
        DllCall("TrackMouseEvent", "Ptr", tme)
    }
}

SetHot(hwnd, on) {
    if !OwnerBtns.Has(hwnd) || OwnerBtns[hwnd].isHot = on
        return
    OwnerBtns[hwnd].isHot := on
    DllCall("InvalidateRect", "Ptr", hwnd, "Ptr", 0, "Int", false)
}

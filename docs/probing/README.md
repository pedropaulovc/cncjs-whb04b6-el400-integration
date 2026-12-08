# Probing and tool changes: operator manual

For Pedro's router: FluidNC 4.1.1 and CNCjs 1.11.5, with a XUNKUANER WP-500 3D probe and a Bobbercycle toolsetter.
Version 2026-12-07. The procedure, numbers and screenshots come from live runs on the machine on 2026-12-06 and 2026-12-07.

Print [probing-manual.pdf](probing-manual.pdf), or read it here.

| Item | Value |
| --- | --- |
| 3D probe | `Pn:P`, normally open, jack P5, `probe/pin: gpio.5:low:pu` |
| Toolsetter | `Pn:T`, normally closed, Z jack P21, `probe/toolsetter_pin: gpio.21:pu` |
| Toolsetter position (machine) | X −531.006, Y −150.781 |
| Travel height for every XY move in the macros | machine Z −5 |
| Tool swap height, also where the setter search starts | machine Z −85, over the setter |
| Setter search | down from −85 at F800 for up to 265 mm, back off 2 mm, then a slow touch at **F30** |
| Stock search (macro 0) | down at F150 for up to 20 mm, back off 2 mm, then a slow touch at **F30** |
| Units, offsets | every macro forces `G21 G94 G90 G49`; **G54 only** |

## 1. How it works (read this once)

![How the setter reference works](img/model.svg)

- **Two inputs, one stop.** The 3D probe (P) and the toolsetter (T) are separate inputs. A probe move (`G38.2`) stops when *either* one triggers.
  - The toolsetter is normally closed. An unplugged or broken setter cable reads as triggered, so every probe move refuses to start (ALARM 4). That is deliberate: it fails safe.
  - The 3D probe is normally open. Unplugged, it looks the same as "not touched". So macro 0 makes you **tap the stylus** before it searches toward the stock.
- **The firmware records the exact trigger height.** On every touch, FluidNC latches the machine Z where the input fired and keeps it in parameter `#5063`. It also prints it as `[PRB:x,y,z:1]`. Every measurement here uses that latched height, never where the machine stopped. The machine coasts about 0.1 mm past the trigger.
- **Work Z0 lives in G54 Z.** Macro 0 touches the stock with the 3D probe and sets G54 Z to that trigger height. The stock top becomes work Z0.
- **The setter reference lives in G59.3 Z.** The same probe then touches the setter. The macro stores **R = setter trigger − G54 Z**, which is how far the setter sits from work Z0. It also copies G54 Z into **G59.3 X** and writes **G59.3 Y = 1** to mark that a reference exists. All three are saved in the controller and survive restarts. Nothing else uses G59.3.
- **A tool change shifts Z0 by the length difference.** A tool that sticks out Δ further touches the setter with the spindle Δ higher. Macro 5 sets **G54 Z = new setter trigger − R**, so work Z0 moves Δ with it and stays on the stock top for the new tool.
- **The interlock catches a stale or missing reference.** Macro 5 switches the spindle off, goes up to Z −5, then stops with **ALARM 5** after moving 0.1 mm further up, and does nothing else, in two cases:
  - work Z0 was changed after the last reference (the Axes widget's Z0 button, the probe widget, the pendant's Probe-Z, the EL400's ABS zero or preset), so G54 Z no longer equals the copy in G59.3 X;
  - no reference was ever stored (G59.3 Y is not 1).
- **Long tools.** All XY travel happens at Z −5. The setter search starts from the swap height, Z −85, so the macros never move fast toward the setter. A tool fits if its tip is still above the setter with the spindle at −85. The 13/32 jobber drill in its chuck (about 184 mm below the spindle nose) cleared it by 111 mm.
- **M6 in a program only pauses.** CNCjs shows a banner, you run macros 4 and 5, then press Resume.
  - The fully automatic CNCjs tool-change mode ("Manual Tool Change (Custom Probing)") is not used. CNCjs 1.11.5 erases its custom probe commands every time a CNCjs page loads (reproduced three times). After that, a tool change would silently skip the measurement.

## 2. One-time setup in CNCjs

1. **Connect.** Start CNCjs (`npm run machine`, http://localhost:8001). In the Connection widget, choose **Grbl**, port **COM5**, baud **115200**, then **Open**. Opening COM5 has not reset the controller so far, so homing was kept.

   ![Connection widget](img/fig-connection.png)

2. **Widgets.** Under Manage Widgets, turn on the **Console**, **Grbl**, **Macro** and **Tool** widgets, plus a **Custom Widget** with title `Probe` and URL `/probe/`. Turn off CNCjs's built-in **Probe** widget; the custom Probe widget replaces it.
3. **Tool widget.** Only one value matters: **Tool Change Position Z = −5**.
   - The pendant's **Safe-Z** and **W-Home** buttons retract to that height, so they stay safe with long tools. The macros don't read the Tool widget at all.
   - The field only appears under a "Manual Tool Change" policy. Pick **Manual Tool Change (WCS)** temporarily, set Z to −5 (each field saves when you leave it), then switch back to **Ignore M6 commands (Default)**. The value is kept.

   ![Tool Change Z](img/fig-tool-z.png) ![Tool widget policy](img/fig-tool.png)

4. **Macros.** In the Macro widget, click **+** once for each macro below. Use these exact names and paste the matching file from [`macros/`](macros) (also printed in Appendix A). Create them in this order so the list sorts 0–6.

   | Name | File | Moves? |
   | --- | --- | --- |
   | `0 Z zero + setter reference` | [0-z-zero-setter-reference.nc](macros/0-z-zero-setter-reference.nc) | yes, 3D probe only |
   | `1 Probe status` | [1-probe-status.nc](macros/1-probe-status.nc) | no |
   | `2 Setter check` | [2-setter-check.nc](macros/2-setter-check.nc) | yes, offsets unchanged |
   | `3 Setter reference` | [3-setter-reference.nc](macros/3-setter-reference.nc) | yes |
   | `4 Tool change: go` | [4-tool-change-go.nc](macros/4-tool-change-go.nc) | yes |
   | `5 Tool change: measure` | [5-tool-change-measure.nc](macros/5-tool-change-measure.nc) | yes |
   | `6 Setter press test` | [6-setter-press-test.nc](macros/6-setter-press-test.nc) | Z only, offsets unchanged |

   ![Macro widget](img/fig-macros.png)

   Clicking a macro's ▶ opens a confirmation showing its G-code. Click **Run**.

   ![Run Macro dialog](img/fig-run-confirm.png)

5. **Check the setup** by running **1 Probe status**. It has to show exactly these pin lines and `TLO:0.000,0.000,0.000`.

   ![Probe status output](img/fig-console-status.png)

> Never put `$G` in a CNCjs macro. CNCjs hides the controller's reply to `$G`, so the macro waits forever at that line.

## 3. Prechecks (start of the day, and after any reset, reconnect or alarm)

- [ ] **Homed since power-up.** FluidNC starts in Alarm until homed. Press **Homing**; never use **Unlock** in place of homing after a power cycle.
- [ ] **CNCjs state:** the header shows **Idle**. In the Grbl widget's Modal Groups, check **P1 (G54)**, **Absolute (G90)** and **Millimeters (G21)**. The macros force these anyway; this check is for your own jogging and MDI.

  ![Grbl widget modal groups](img/fig-grbl.png)

- [ ] **Tool Change Policy** is **Ignore M6 commands (Default)**.
- [ ] **1 Probe status:** the pin lines match, `TLO` is 0, and after a reference **G59.3 X equals G54 Z** and **G59.3 Y is 1**.
- [ ] **Setter top is clean.** A chip on the button adds its thickness one-for-one to the next tool length.
- [ ] **6 Setter press test**, daily, before the first tool measurement. Run it over the setter, e.g. right after **4 Tool change: go**. It switches the spindle off first.
  - Z moves to machine −12 at the current XY (down from the top, up from the swap height), then creeps up for about 25 s.
  - At rest the Probe widget reads **No touch**. Press the setter plunger once: it must read **Touch detected: Toolsetter**, Z stops, the console shows `[PRB:…:1]`, and the macro ends without an alarm.
  - Watch the widget, not just the console: a probe move stops on either input, so a bumped 3D probe also gives `[PRB:…:1]`.
  - If you get ALARM 5 instead, the setter did not respond. Don't measure tools until it's fixed: a setter that never triggers would let the next measurement drive the tool into it at F800.

  ![Setter press test output](img/fig-console-press.png) ![Toolsetter touch indicator](img/fig-toolsetter-touch.png)

- [ ] **Setter repeatability** (weekly, or when in doubt): with any tool in, run **2 Setter check**. The three slow `PRB` Z values must agree within **0.01 mm**.
  - End mill, 2026-12-06: −347.038 three times.
  - Jobber drill in its chuck, 2026-12-07: −196.181, −196.175, −196.175.

  ![Setter check output](img/fig-console-check.png)

The 3D probe has no separate daily test. Macro 0 tests it right before it probes, through the tap gate in step 2 below.

## 4. Set up a job

**Step 1. XY zero (optional).** Use the Probe widget: Zero → touch plate **3D Probe** → **XY**, then pick the corner. That routine is the widget's own. Even if you use **XYZ**, still run macro 0 afterwards: it replaces Z0 with the trigger-based value and stores the setter reference.

**Step 2. Z zero + setter reference (macro 0, 3D probe only).** Never run it with a cutter: a cutter doesn't trigger on the stock and would plunge into it.

1. Put the 3D probe in the spindle, with the **spindle off**, and plug in the probe cable.
2. Jog over a flat spot of the stock top, **3–8 mm above** it.
3. Run **0 Z zero + setter reference**, then **tap the stylus** sideways once, within about 25 s. What should happen:
   - **Tap gate:** Z creeps up until your tap (5 mm at most). No tap, or the probe is unplugged: ALARM 5 and nothing else moves. Don't keep the stylus deflected: the next probe move refuses to start while it reads touched (ALARM 4).
   - search down at F150 (max 20 mm), back off 2 mm, then a slow touch at F30. G54 Z is set to the trigger height;
   - up to Z −5, over the setter, down to −85, then a search at F800, a 2 mm back-off and a slow touch at F30;
   - **R** is stored in G59.3 Z, the G54 Z copy in G59.3 X and the "reference stored" mark in G59.3 Y; up to −5.
4. Check the `$#` lines at the end of the console: **G59.3 X equals G54 Z** and **G59.3 Y is 1**.
   - Example from 2026-12-07, with the probe held in the drill chuck: stock trigger −180.594 became G54 Z; setter trigger −211.238; G59.3 = −180.594, 1, −30.644, so the setter trigger was 30.644 mm below the stock top. The day before, 14 mm further along X, it was 30.681; stock that isn't perfectly flat moves R by a few hundredths.
   - `PRB` lines can appear one line below the command that caused them. That is just CNCjs's console ordering.

![Macro 0 output](img/fig-console-zero.png)

**Step 3. First cutter (macros 4 and 5).**

1. Run **4 Tool change: go**. The spindle stops, Z goes up to −5, the head moves over the setter and down to the swap height −85.
2. Swap the probe for the cutter. Unplug the probe cable or put the probe somewhere it can't get knocked.
3. Run **5 Tool change: measure**. What should happen:
   - the interlock check;
   - up to −5, over the setter, down to −85, then a search at F800, a back-off and a slow touch at F30;
   - the new G54 Z is set, the interlock copy is refreshed, and the head goes up to −5.

   At the top of the console you'll see `G91 G38.2 Z0.1 F10` followed by `ok`. That line sits inside the interlock. The controller acknowledges it and skips it when the reference is valid.
4. Check the result. G54 Z should change by the length difference between the old and new tool. A longer tool makes G54 Z higher (less negative); a shorter one makes it lower. Live examples:

   | Day, R | Tool in | Setter trigger | New G54 Z |
   | --- | --- | --- | --- |
   | 12-06, R −30.681 | 3D probe (reference) | −289.925 | −259.244 |
   | 12-06 | End mill, 57.11 mm **shorter** than the probe | −347.038 | −316.356 (≈ −347.038 + 30.681) |
   | 12-07 | 13/32 jobber drill in chuck, 150.86 mm **longer** than the end mill | −196.181 | −165.500 (≈ −196.181 + 30.681) |
   | 12-07, R −30.644 | 3D probe in the drill chuck (reference) | −211.238 | −180.594 |
   | 12-07 | Jobber drill, re-seated in the chuck | −196.056 | −165.412 (≈ −196.056 + 30.644) |

   `≈` because FluidNC adds the unrounded values and `$#` shows three decimals, so a hand sum can be off by 0.001.

   Measuring the same end mill a second time changed G54 Z by 0.000.

![Macro 5 output](img/fig-console-measure.png)

**Step 4. Accuracy check** (first job of the day, or whenever a result looks wrong):

1. Jog the cutter over the spot that macro 0 probed and send `G0 Z10`. That leaves room if Z0 turned out wrong.
2. Jog down in small steps until the tool is about 1 mm above the stock.
3. Slide paper of known thickness under the cutter. Step Z down **0.01** at a time until the paper just drags.
4. **Work Z** (Axes widget, or the EL400) should read the paper thickness within about **0.02**. With 0.06 mm paper it read 0.068, an error of 0.008 mm, both times: the end mill on 2026-12-06 and the 184 mm jobber drill on 2026-12-07.

![Axes widget during the paper test](img/fig-dro-paper.png)

**Step 5. Run the program.**

## 5. Tool change during a program (M6)

When the program reaches `M6`, CNCjs pauses and shows:

![M6 banner](img/fig-m6-banner.png)

1. Run **4 Tool change: go**.
2. Swap the tool.
3. Run **5 Tool change: measure**, then check the `$#` lines: G54 Z changed by the length difference, and G59.3 X equals G54 Z.
4. Press **Resume** (▶) in the toolbar above the visualizer.

   ![Resume button](img/fig-resume-toolbar.png)

The program continues from the head parked at Z −5 over the setter. The macros leave FluidNC in `G0 G21 G90 G94 G49 G54`, spindle off, feed F30. Check once that your post processor writes these after each `M6`:

- `M3 S…`, because both macros switch the spindle **off** and nothing switches it back on;
- `G20`, for inch programs: the macros switch to millimetres, and an inch program that only sets `G20` in its header would run the rest of the job 25.4× too small;
- an XY move (`G0 X… Y…`) before any Z move down toward the stock;
- an explicit `F…` on the first feed move, because the macros leave the feed at F30.

## 6. Rules

- **Any new Z0 needs a new reference.** If you set Z0 some other way (the Axes widget's Z0 button, the probe widget's Z or XYZ, the pendant's Probe-Z, the EL400's ABS zero or preset), run **3 Setter reference** right afterwards, with the *same* tool still in. Otherwise macro 5 stops with the interlock alarm.
- **Macro 0 is for the 3D probe only.**
- **Never start the spindle with the 3D probe in.** The macros only turn the spindle off.
- **G54 only.** The macros read and write G54 (`P1`, `#5223`).
- **Don't edit G59.3 by hand.** It holds the setter reference.
- **After any alarm:** Unlock, then run **1 Probe status** right away, before any jog, MDI line or other macro. An alarm in the middle of a macro can leave relative mode (G91) or a probe motion mode (G38.2) active; that macro restores `G21 G94 G90 G49` and switches back to `G0`.

## 7. Troubleshooting

After every Unlock in this table, run **1 Probe status** right away, before any jog, MDI line or other macro.

The interlock alarm (first row) looks like this:

![Interlock alarm](img/fig-interlock.png)

| What you see | Meaning | Fix |
| --- | --- | --- |
| Macro 5 ends with `ALARM:5` right after `o100 if …` / `G91 G38.2 Z0.1 F10`; the head is at machine Z −4.9, still above wherever it was | Interlock: work Z0 changed after the last reference, or no reference was ever stored | Unlock. Then either run macro 0 again with the 3D probe, or put back the tool that set Z0 and run **3 Setter reference**. |
| Macro 0 ends with `ALARM:5` before touching the stock | Tap gate: no tap within about 25 s, or the probe cable is unplugged or its battery is dead | Unlock, plug in or change the CR2032, and run macro 0 again. |
| Macro 6 ends with `ALARM:5` | The setter didn't respond to the press | Unlock. Check the setter and its wiring before measuring any tool. |
| `ALARM:5 (Probe fail)` during a setter search | Nothing triggered within 265 mm of −85: the tool isn't over the setter, or the setter didn't respond | Unlock, find the cause, then run **6 Setter press test**. |
| `ALARM:4` at the start of a probe move | An input was already triggered: setter unplugged, stylus still deflected or resting on something, or chips on the setter | Clear the cause, check the Probe widget reads **No touch**, then Unlock. |
| Probe widget shows **Toolsetter** at rest | The setter circuit is open: unplugged cable or broken wire | Plug it in or repair it. Probing is blocked until then. |
| Macro stops partway and the last console line has no `ok` | CNCjs is waiting for a reply that never comes, e.g. a `$G` line | Remove `$G` from the macro. Close and reopen the port in the Connection widget to clear the stuck queue. |
| A jog ends in a soft-limit alarm | The jog target was beyond machine travel (Z runs from −356 to 0), e.g. a 100 mm step | Unlock, choose a smaller step. Homing is kept. |

## Appendix A: macro listings

`0 Z zero + setter reference`

```gcode
(Z ZERO + SETTER REFERENCE - 3D PROBE ONLY. A cutter does not trigger on the stock and would plunge into it)
(Start with the probe 3-8 mm above the stock top, over the spot to zero)
(Then TAP THE STYLUS within about 25 s: it proves the probe is plugged in before it searches toward the stock)
M5
G21 G94 G90 G49 G54
(Tap gate: Z creeps up, at most 5 mm in about 25 s, until the stylus is tapped. No tap = ALARM 5 and nothing else moves)
G91 G38.2 Z5 F10
G4 P2
(Touch the stock: fast search max 20 mm, back off 2 mm, slow touch)
G38.2 Z-20 F150
G0 Z2
G38.2 Z-5 F30
G90
(Work Z0 = slow trigger height, #5063 in machine coordinates)
G10 L2 P1 Z[#5063]
(Up to the top before any XY move, then measure the same probe on the setter)
G53 G0 Z-5
G53 G0 X-531.006 Y-150.781
G53 G0 Z-85
G91 G38.2 Z-265 F800
G0 Z2
G38.2 Z-5 F30
G90
(Store G59.3 Z = setter height above work Z0, G59.3 X = copy of G54 Z, G59.3 Y = 1 = reference stored)
G10 L2 P9 X[#5223] Y1 Z[#5063 - #5223]
G53 G0 Z-5
$#
```

`1 Probe status`

```gcode
(PROBE STATUS - no motion. Restores G21 G94 G90 G49 and cancels a probe motion mode left by an alarm. Read the console:)
(/probe pins must be gpio.5:low:pu and gpio.21:pu)
(G54 Z = work zero. G59.3: X must equal G54 Z, Y must be 1, Z = setter reference. TLO must be 0)
G21 G94 G90 G49
G0
$/probe
$#
```

`2 Setter check`

```gcode
(SETTER CHECK - 3 slow touches with the current tool. Changes no offsets)
(Compare the three PRB Z values in the console: spread should be 0.01 mm or less)
M5
G21 G94 G90 G49
G53 G0 Z-5
G53 G0 X-531.006 Y-150.781
G53 G0 Z-85
G91 G38.2 Z-265 F800
G0 Z2
G38.2 Z-5 F30
G0 Z2
G38.2 Z-5 F30
G0 Z2
G38.2 Z-5 F30
G90
G53 G0 Z-5
```

`3 Setter reference`

```gcode
(SETTER REFERENCE - run right after setting work Z0, with that same tool still in the spindle)
M5
G21 G94 G90 G49 G54
G53 G0 Z-5
G53 G0 X-531.006 Y-150.781
G53 G0 Z-85
(Search down from the change height, back off 2 mm, slow touch. Firmware latches the trigger height in #5063)
G91 G38.2 Z-265 F800
G0 Z2
G38.2 Z-5 F30
G90
(Store G59.3 Z = setter height above work Z0, G59.3 X = copy of G54 Z, G59.3 Y = 1 = reference stored)
G10 L2 P9 X[#5223] Y1 Z[#5063 - #5223]
G53 G0 Z-5
$#
```

`4 Tool change: go`

```gcode
(TOOL CHANGE 1 - spindle off, up to the top, over the setter, down to the change height Z -85)
M5
G21 G94 G90 G49
G53 G0 Z-5
G53 G0 X-531.006 Y-150.781
G53 G0 Z-85
```

`5 Tool change: measure`

```gcode
(TOOL CHANGE 2 - measure the new tool and move work Z0 to match)
M5
G21 G94 G90 G49 G54
G53 G0 Z-5
(Interlock: stop with ALARM 5 instead of setting a wrong Z0 when work Z0 was changed)
(since the last Setter reference or tool change, or no reference was ever stored)
o100 if [[#5381 NE #5223] OR [#5382 NE 1]]
G91 G38.2 Z0.1 F10
o100 endif
G90
G53 G0 X-531.006 Y-150.781
G53 G0 Z-85
(Search down from the change height, back off 2 mm, slow touch)
G91 G38.2 Z-265 F800
G0 Z2
G38.2 Z-5 F30
G90
(New G54 Z = trigger height minus setter reference; refresh the interlock copy)
G10 L2 P1 Z[#5063 - #5383]
G10 L2 P9 X[#5223]
G53 G0 Z-5
$#
```

`6 Setter press test`

```gcode
(SETTER PRESS TEST - daily, before the first tool measurement. Changes no offsets. Spindle off)
(Moves Z to machine -12 at the current XY, then Z creeps up at most 5 mm: press the setter plunger within about 25 s)
(The Probe widget must show Toolsetter. ALARM 5 = the setter did not respond: do not measure tools until fixed)
M5
G21 G94 G90 G49
G53 G0 Z-12
G91 G38.2 Z5 F10
G90 G0
```

CNCjs sends the `[#…]` expressions and `o100 if` lines to FluidNC unchanged. Its own expression evaluator rejects them, logs a parse error on the server, and passes the line through as written. It also strips `( … )` comments before sending, so FluidNC's `(print,…)` messages never reach the controller; the macros use `$#` instead.

FluidNC won't probe slower than about 12 mm/min, measured: 1 mm took 5 s at both F1 and F10. That's why the tap gates use 5 mm at F10 to get a window of about 25 s.

## Appendix B: validation

| Check | Result |
| --- | --- |
| Input test, held presses (2026-12-06) | Probe 3/3 sideways + 2/2 up gave P; setter 3/3 gave T; unplugged setter gave T for 5 s |
| 5 slow touches, end mill on the setter | spread 0.006 mm, then 0.000 mm on a second run |
| 5 slow touches, 3D probe on stock | spread 0.012 mm |
| Interlock with no reference stored | ALARM:5 after +0.1 mm; homing kept after Unlock |
| Macro 0 → 4 → swap → 5, live (end mill) | G54 Z −259.244 → −316.356, as calculated |
| Macro 5 repeated on the same end mill | G54 Z unchanged (0.000) |
| Paper test, 0.06 mm paper, end mill (12-06) | Work Z 0.068, an error of 0.008 mm |
| Macro 5 with the jobber drill, search from −85 at F800 (12-07) | trigger −196.181; G54 Z −316.356 → −165.500, as calculated; 27 s total |
| Macro 2 with the jobber drill | −196.181 / −196.175 / −196.175 |
| Interlock `OR` condition, G59.3 Y sentinel, `G49`, `G0` after a probe mode (12-07) | all accepted by FluidNC 4.1.1 and passed through unchanged by CNCjs; `G80` was rejected for the next `G10 … Y1` ("Bad GCode"), so the macros use `G0` |
| Macro 6 setter press test (12-07) | press stopped the creep at −10.806 (`PRB … :1`), no alarm |
| Macro 0 tap gate (12-07) | no tap: ALARM:5 after the 5 mm creep, nothing else moved; with a tap: triggered at −170.994, then the full sequence ran |
| Full run 6 → 0 → 4 → swap → 5 after a controller restart and re-homing (12-07) | R −30.644; drill G54 Z −165.412 (≈ −196.056 + 30.644); 29 s for macro 5 |
| Revised macro 5 (M5 and Z −5 before the interlock, G59.3 Y mark), 12-07 | with Y = 0: up to −5, ALARM:5 at −4.900, offsets unchanged; with Y = 1: drill −196.056 again, G54 Z −165.412 unchanged, 33 s |
| Revised macro 1 after that alarm | `$G` back to `G0 G54 G17 G21 G90 G94` |
| Paper test, 0.06 mm paper, jobber drill (12-07) | Work Z 0.068, an error of 0.008 mm |
| M6 in a program | CNCjs paused with the "M6 Tool Change" banner; macros ran while paused; Resume finished the program |
| CNCjs Custom Probing commands | Erased on every page load (3/3), so that mode is not used |

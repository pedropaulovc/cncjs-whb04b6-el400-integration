# Probing and tool changes: operator manual

For Pedro's router: FluidNC 4.1.1 and CNCjs 1.11.5, with a XUNKUANER WP-500 3D probe and a Bobbercycle toolsetter.
Version 2026-12-06. Every step and screenshot in this manual comes from a live run on the machine that day.

Print [probing-manual.pdf](probing-manual.pdf), or read it here.

| Item | Value |
| --- | --- |
| 3D probe | `Pn:P`, normally open, jack P5, `probe/pin: gpio.5:low:pu` |
| Toolsetter | `Pn:T`, normally closed, Z jack P21, `probe/toolsetter_pin: gpio.21:pu` |
| Toolsetter position (machine) | X −531.006, Y −150.781 |
| Tool change position (machine) | X −531.006, Y −150.781, Z −160 |
| Probe start height over setter | Z −250 (machine) |
| Search / measure feeds | search F200 (setter) or F150 (stock), then a slow touch at **F30** |
| Work offset used | **G54 only** |

## 1. How it works (read this once)

![How the setter reference works](img/model.svg)

- **Two inputs, one stop.** The 3D probe (P) and the toolsetter (T) are separate inputs. A probe move (`G38.2`) stops when *either* one triggers.
  - The toolsetter is normally closed. An unplugged or broken setter cable reads as triggered, which blocks all probing. That is deliberate: it fails safe.
- **The firmware records the exact trigger height.** On every touch, FluidNC latches the machine Z where the input fired and keeps it in parameter `#5063`. It also prints it as `[PRB:x,y,z:1]`. Every measurement here uses that latched height, never where the machine stopped. The machine coasts about 0.1 mm past the trigger.
- **Work Z0 lives in G54 Z.** Macro 0 touches the stock with the 3D probe and sets G54 Z to that trigger height. The stock top becomes work Z0.
- **The setter reference lives in G59.3 Z.** The same tool then touches the setter. The macro stores **R = setter trigger − G54 Z**, which is how far the setter sits from work Z0. It also copies G54 Z into **G59.3 X** for the interlock. Both are saved in the controller and survive restarts. Nothing else uses G59.3.
- **A tool change shifts Z0 by the length difference.** A new tool that sticks out Δ further touches the setter Δ higher. Macro 5 sets **G54 Z = new setter trigger − R**, so work Z0 moves Δ with it and stays on the stock top for the new tool.
- **The interlock catches a stale reference.** If work Z0 was changed after the last reference, the setter reference no longer matches the stock. Examples: the Axes widget "Z0" button, the probe widget, the pendant's Probe-Z. When that has happened, G54 Z no longer equals the copy in G59.3 X, and macro 5 stops with **ALARM 5**. It moves 0.1 mm up and does nothing else, so it never sets a wrong Z0.
- **M6 in a program only pauses.** CNCjs shows a banner, you run macros 4 and 5, then press Resume.
  - The fully automatic CNCjs tool-change mode ("Manual Tool Change (Custom Probing)") is not used. CNCjs 1.11.5 erases its custom probe commands every time a CNCjs page loads (reproduced three times). After that, a tool change would silently skip the measurement.

## 2. One-time setup in CNCjs

1. **Connect.** Start CNCjs (`npm run machine`, http://localhost:8001). In the Connection widget, choose **Grbl**, port **COM5**, baud **115200**, then **Open**. Opening COM5 has not reset the controller so far, so homing was kept.

   ![Connection widget](img/fig-connection.png)

2. **Widgets.** Under Manage Widgets, turn on the **Console**, **Grbl**, **Macro** and **Tool** widgets, plus a **Custom Widget** with title `Probe` and URL `/probe/`. Turn off CNCjs's built-in **Probe** widget; the custom Probe widget replaces it.
3. **Tool widget positions.** The position fields only appear for a "Manual Tool Change" policy:
   - Pick **Manual Tool Change (WCS)** temporarily and enter the values below. Each field saves as soon as you leave it.
   - Switch the policy back to **Ignore M6 commands (Default)**. The values are kept.
   - The pendant's **Safe-Z** and **W-Home** buttons also retract to Tool Change Z (−160).

   | Field | X | Y | Z |
   | --- | --- | --- | --- |
   | Tool Change Position | −531.006 | −150.781 | −160 |
   | Tool Probe Position | −531.006 | −150.781 | −250 |

   ![Tool widget positions](img/fig-tool-positions.png) ![Tool widget policy](img/fig-tool.png)

4. **Macros.** In the Macro widget, click **+** once for each macro below. Use these exact names and paste the matching file from [`macros/`](macros) (also printed in the appendix). Create them in this order so the list sorts 0–5.

   | Name | File | Moves? |
   | --- | --- | --- |
   | `0 Z zero + setter reference` | [0-z-zero-setter-reference.nc](macros/0-z-zero-setter-reference.nc) | yes |
   | `1 Probe status` | [1-probe-status.nc](macros/1-probe-status.nc) | no |
   | `2 Setter check` | [2-setter-check.nc](macros/2-setter-check.nc) | yes, offsets unchanged |
   | `3 Setter reference` | [3-setter-reference.nc](macros/3-setter-reference.nc) | yes |
   | `4 Tool change: go` | [4-tool-change-go.nc](macros/4-tool-change-go.nc) | yes |
   | `5 Tool change: measure` | [5-tool-change-measure.nc](macros/5-tool-change-measure.nc) | yes |

   ![Macro widget](img/fig-macros.png)

   Clicking a macro's ▶ opens a confirmation showing its G-code. Click **Run**.

   ![Run Macro dialog](img/fig-run-confirm.png)

5. **Check the setup** by running **1 Probe status**. It has to show exactly these pin lines and `TLO:0.000,0.000,0.000`.

   ![Probe status output](img/fig-console-status.png)

> Never put `$G` in a CNCjs macro. CNCjs hides the controller's reply to `$G`, so the macro waits forever at that line.

## 3. Prechecks (start of the day, and after any reset, reconnect or alarm)

- [ ] **Homed since power-up.** FluidNC starts in Alarm until homed. Press **Homing**; never use **Unlock** in place of homing after a power cycle.
- [ ] **CNCjs state:** the header shows **Idle**. In the Grbl widget's Modal Groups, check **P1 (G54)**, **Absolute (G90)** and **Millimeters (G21)**.

  ![Grbl widget modal groups](img/fig-grbl.png)

- [ ] **Tool Change Policy** is **Ignore M6 commands (Default)**.
- [ ] **1 Probe status:** the pin lines match, `TLO` is 0, and after a reference **G59.3 X equals G54 Z**.
- [ ] **Inputs**, watched on the Probe widget's indicator:
  - At rest it shows **No touch**.
  - Press the setter plunger: **Touch detected: Toolsetter**.
  - Deflect the probe stylus with its cable plugged in: **Touch detected: Probe**. If nothing happens, check the CR2032 battery.
  - If it reads Toolsetter at rest, the setter cable is unplugged or broken. Plug it in.

  ![Toolsetter touch indicator](img/fig-toolsetter-touch.png)

- [ ] **Setter top is clean.** A chip on the button adds its thickness one-for-one to the next tool length.
- [ ] **Setter repeatability** (daily, or when in doubt): with any tool in, run **2 Setter check**. The three slow `PRB` Z values must agree within **0.01 mm**. On 2026-12-06 they were identical: −347.038 three times.

  ![Setter check output](img/fig-console-check.png)

## 4. Set up a job

**Step 1. XY zero (optional).** Use the Probe widget: Zero → touch plate **3D Probe** → **XY**, then pick the corner. That routine is the widget's own. Even if you use **XYZ**, still run macro 0 afterwards: it replaces Z0 with the trigger-based value and stores the setter reference.

**Step 2. Z zero + setter reference (macro 0).**

1. Put the 3D probe in the spindle, with the **spindle off**, and plug in the probe cable.
2. Jog over a flat spot of the stock top, **3–8 mm above** it. The search goes 10 mm down, and the stylus only has about 2 mm of overtravel.
3. Run **0 Z zero + setter reference**. What should happen:
   - search down at F150, back off 2 mm, then a slow touch at F30;
   - G54 Z is set to the trigger height, and the probe rises 5 mm;
   - Z goes up to −160, the probe moves over the setter, drops to −250, then searches at F200, backs off and does a slow touch at F30;
   - **R** is stored in G59.3 Z and the G54 Z copy in G59.3 X; the probe goes back up to −160.
4. Check the `$#` lines at the end of the console: **G59.3 X equals G54 Z**.
   - Example from 2026-12-06: G54 Z −259.244, and G59.3 = −259.244, 0, −30.681, so the setter was 30.681 mm below the stock top.
   - `PRB` lines can appear one line below the command that caused them. That is just CNCjs's console ordering.

![Macro 0 output](img/fig-console-zero.png)

**Step 3. First cutter (macros 4 and 5).**

1. Run **4 Tool change: go**. The spindle stops, Z rises to −160 and the head moves over the setter.
2. Swap the probe for the cutter. Unplug the probe cable or put the probe somewhere it can't get knocked.
3. Run **5 Tool change: measure**. What should happen:
   - the interlock check;
   - Z up to −160, over the setter, down to −250, then a search at F200 and a slow touch at F30;
   - the new G54 Z is set, and the interlock copy is refreshed.

   At the top of the console you'll see `G91 G38.2 Z0.1 F10` followed by `ok`. That line sits inside the interlock. The controller acknowledges it and skips it when the reference is valid.
4. Check the result. G54 Z should change by the length difference between the old and new tool:
   - On 2026-12-06 the end mill touched the setter at −347.038, the probe at −289.925, so the end mill sticks out 57.11 mm further.
   - G54 Z went from −259.244 to −316.356, which is −347.038 + 30.681.
   - Measuring the same end mill again gave −316.356, a difference of 0.000.

![Macro 5 output](img/fig-console-measure.png)

**Step 4. Accuracy check** (first job of the day, or whenever a result looks wrong):

1. Jog the cutter over the spot that macro 0 probed and send `G0 Z1`.
2. Slide paper of known thickness under the cutter. Step Z down **0.01** at a time until the paper just drags.
3. **Work Z** should read the paper thickness within about **0.02**. On 2026-12-06 it read 0.068 with 0.06 mm paper, an error of 0.008 mm.

![DRO during the paper test](img/fig-dro-paper.png)

**Step 5. Run the program.**

## 5. Tool change during a program (M6)

When the program reaches `M6`, CNCjs pauses and shows:

![M6 banner](img/fig-m6-banner.png)

1. Run **4 Tool change: go**.
2. Swap the tool.
3. Run **5 Tool change: measure**, then check the `$#` lines: G54 Z changed by the length difference, and G59.3 X equals G54 Z.
4. Press **Resume** (▶) in the toolbar above the visualizer.

   ![Resume button](img/fig-resume-toolbar.png)

Spindle: both macros switch it **off** (`M5`), and nothing in them switches it back on. The program has to do that after the tool change. Check once that your post processor writes `M3 S…` after each `M6`. Otherwise the new tool will plunge into the stock without spinning.

## 6. Rules

- **Any new Z0 needs a new reference.** If you set Z0 some other way (DRO "Z0" button, the probe widget's Z or XYZ, the pendant's Probe-Z), run **3 Setter reference** right afterwards, with the *same* tool still in. Otherwise macro 5 stops with the interlock alarm.
- **Never start the spindle with the 3D probe in.** The macros only turn the spindle off.
- **G54 only.** The macros read and write G54 (`P1`, `#5223`).
- **Don't edit G59.3 by hand.** It holds the setter reference.
- **After any alarm:** Unlock, then run **1 Probe status**. An alarm in the middle of a macro can leave the controller in relative mode (G91), and that macro switches it back to G90.

## 7. Troubleshooting

| What you see | Meaning | Fix |
| --- | --- | --- |
| Macro 5 ends at once with `ALARM:5` right after `o100 if [#5381 NE #5223]` / `G91 G38.2 Z0.1 F10`; the head only moves 0.1 mm up | Interlock: work Z0 changed after the last reference | Unlock. Then either run macro 0 again with the 3D probe, or put back the tool that set Z0 and run **3 Setter reference**. |
| `ALARM:5 (Probe fail)` during a search | Nothing triggered: the tool is too short to reach the setter from −250 within 100 mm, the setter cable is out, or the tool isn't over the setter | Unlock, then fix the cause. For a very short tool, lower Tool Probe Z in the macros. |
| `ALARM:4` at the start of a probe move | An input was already triggered: setter unplugged, stylus resting on something, or chips on the setter | Clear the cause, check the indicator reads **No touch**, then Unlock. |
| Probe widget shows **Toolsetter** at rest | The setter circuit is open: unplugged cable or broken wire | Plug it in or repair it. Probing is blocked until then. |
| Macro stops partway and the last console line has no `ok` | CNCjs is waiting for a reply that never comes, e.g. a `$G` line | Remove `$G` from the macro. Close and reopen the port in the Connection widget to clear the stuck queue. |

## Appendix A: macro listings

`0 Z zero + setter reference`

```gcode
(Z ZERO + SETTER REFERENCE - tool or 3D probe 3-8 mm above the stock top, over the spot to zero)
M5
G90 G54
(Touch the stock: fast search max 10 mm, back off 2 mm, slow touch)
G91 G38.2 Z-10 F150
G0 Z2
G38.2 Z-5 F30
G90
(Work Z0 = slow trigger height, #5063 in machine coordinates)
G10 L2 P1 Z[#5063]
G91 G0 Z5
G90
(Measure the same tool on the setter and store the reference)
G53 G0 Z-160
G53 G0 X-531.006 Y-150.781
G53 G0 Z-250
G91 G38.2 Z-100 F200
G0 Z2
G38.2 Z-5 F30
G90
G10 L2 P9 X[#5223] Z[#5063 - #5223]
G53 G0 Z-160
$#
```

`1 Probe status`

```gcode
(PROBE STATUS - no motion. Also restores absolute mode G90. Read the console:)
(/probe pins must be gpio.5:low:pu and gpio.21:pu)
(G54 Z = work zero. G59.3 Z = setter reference. G59.3 X must equal G54 Z. TLO must be 0)
G90
$/probe
$#
```

`2 Setter check`

```gcode
(SETTER CHECK - 3 slow touches with the current tool. Changes no offsets)
(Compare the three PRB Z values in the console: spread should be 0.01 mm or less)
M5
G90
G53 G0 Z-160
G53 G0 X-531.006 Y-150.781
G53 G0 Z-250
G91 G38.2 Z-100 F200
G0 Z2
G38.2 Z-5 F30
G0 Z2
G38.2 Z-5 F30
G0 Z2
G38.2 Z-5 F30
G90
G53 G0 Z-160
```

`3 Setter reference`

```gcode
(SETTER REFERENCE - run right after setting work Z0, with that same tool still in the spindle)
M5
G90 G54
G53 G0 Z-160
G53 G0 X-531.006 Y-150.781
G53 G0 Z-250
(Fast search down, back off 2 mm, slow touch. Firmware latches the trigger height in #5063)
G91 G38.2 Z-100 F200
G0 Z2
G38.2 Z-5 F30
G90
(Store G59.3 Z = setter height above work Z0, and G59.3 X = copy of G54 Z for the interlock)
G10 L2 P9 X[#5223] Z[#5063 - #5223]
G53 G0 Z-160
$#
```

`4 Tool change: go`

```gcode
(TOOL CHANGE 1 - go to the change position: spindle off, Z up, over the setter)
M5
G90
G53 G0 Z-160
G53 G0 X-531.006 Y-150.781
```

`5 Tool change: measure`

```gcode
(TOOL CHANGE 2 - measure the new tool and move work Z0 to match)
(Interlock: if work Z0 was changed since the last Setter reference or tool change,)
(stop with ALARM 5 here instead of setting a wrong Z0. Fix: run Setter reference)
o100 if [#5381 NE #5223]
G91 G38.2 Z0.1 F10
o100 endif
M5
G90 G54
G53 G0 Z-160
G53 G0 X-531.006 Y-150.781
G53 G0 Z-250
(Fast search down, back off 2 mm, slow touch)
G91 G38.2 Z-100 F200
G0 Z2
G38.2 Z-5 F30
G90
(New G54 Z = trigger height minus setter reference; refresh the interlock copy)
G10 L2 P1 Z[#5063 - #5383]
G10 L2 P9 X[#5223]
G53 G0 Z-160
$#
```

CNCjs sends the `[#…]` expressions to FluidNC unchanged. Its own expression evaluator rejects them, logs a parse error on the server, and passes the line through as written. It also strips `( … )` comments before sending, so FluidNC's `(print,…)` messages never reach the controller; the macros use `$#` instead.


## Appendix B: validation, 2026-12-06

| Check | Result |
| --- | --- |
| Input test, held presses | Probe 3/3 sideways + 2/2 up gave P; setter 3/3 gave T; unplugged setter gave T for 5 s |
| 5 slow touches, end mill on the setter | spread 0.006 mm, then 0.000 mm on a second run |
| 5 slow touches, 3D probe on stock | spread 0.012 mm |
| Interlock with no reference stored | ALARM:5 after +0.1 mm; homing kept after Unlock |
| Macro 0 → 4 → swap → 5, live | G54 Z −259.244 → −316.356, as calculated |
| Macro 5 repeated on the same end mill | G54 Z unchanged (0.000) |
| Macro 2 with the end mill | −347.038 three times |
| Paper test, 0.06 mm paper | Work Z 0.068, an error of 0.008 mm |
| M6 in a program | CNCjs paused with the "M6 Tool Change" banner; macros ran while paused; Resume finished the program |
| CNCjs Custom Probing commands | Erased on every page load (3/3), so that mode is not used |


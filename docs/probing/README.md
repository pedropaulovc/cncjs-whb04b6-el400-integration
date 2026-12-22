# Probing and tool changes: operator manual

For Pedro's router: FluidNC 4.1.1 and CNCjs 1.11.5, with a XUNKUANER WP-500 3D probe and a Bobbercycle toolsetter.
Version 2026-12-21. The procedure and numbers come from live runs on the machine on 2026-12-06 and 2026-12-07. The screenshots of the Probe widget and the console were retaken on 2026-12-21 with cncjs-probe 0.2.5 in the simulator, set up with this machine's setter position and the heights of the 2026-12-07 example: they read **SIMULATOR** where the machine shows **COM5**, and repeated touches agree exactly. The other screenshots are from the machine. Appendix D lists later checks and whether each ran on the machine or in the simulator.

| Item | Value |
| --- | --- |
| Where it runs | **Probe widget → Tool change** tab (cncjs-probe 0.2.5); XY zero on its **Zero** tab. The CNCjs macros are the fallback (Appendix C). |
| 3D probe | `Pn:P`, normally open, jack P5, `probe/pin: gpio.5:low:pu` |
| Toolsetter | `Pn:T`, normally closed, Z jack P21, `probe/toolsetter_pin: gpio.21:pu` |
| Toolsetter position (machine) | X −531.006, Y −150.781 |
| Travel height for every Tool change XY move | machine Z −5 |
| Tool swap height, also where the setter search starts | machine Z −85, over the setter |
| Setter search | down from −85 at F800 for up to 265 mm, back off 2 mm, then a slow touch at **F30** |
| Stock search (Z zero) | down at F150 for up to 20 mm, back off 2 mm, then a slow touch at **F30** |
| Units, offsets | widget preserves `G20`/`G21` (runs probing in `G21`, restores on completion, recovers via **Status** if aborted) and uses the active WCS (`G54`–`G59`; `G59.3` holds the setter reference). Measure tool moves the Z of every WCS `G54`–`G59` by the length difference. Fallback macros still force `G21` and `G54`. |

## 1. How it works (read this once)

![How the setter reference works](img/model.svg)

- **Two inputs, one stop.** The 3D probe (P) and the toolsetter (T) are separate inputs. A probe move (`G38.2`) stops when *either* one triggers.
  - The toolsetter is normally closed. An unplugged or broken setter cable reads as triggered, so every probe move refuses to start (ALARM 4). That is deliberate: it fails safe.
  - The 3D probe is normally open. Unplugged, it looks the same as "not touched". So **Z zero + setter reference** makes you **tap the stylus** before it searches toward the stock.
- **The firmware records the exact trigger position.** On every touch, FluidNC latches the machine position where the input fired: X in `#5061`, Y in `#5062`, Z in `#5063`. It also prints it as `[PRB:x,y,z:1]`. Every zero and measurement here uses that latched position, never where the machine stopped: the machine coasts about 0.1 mm past the trigger (0.106 mm after an F100 search), so a zero taken at the stop position would carry that overtravel.
- **Work Z0 lives in the active WCS (`G54`–`G59`).** **Z zero + setter reference** touches the stock with the 3D probe and sets the active WCS Z (`G10 L2 P0`) to that trigger height. The stock top becomes work Z0. (`G59.1`–`G59.3` are blocked because `G59.3` holds the setter reference.)
- **The setter reference lives in G59.3 Z.** The same probe then touches the setter. The widget stores **R = setter trigger − active WCS Z**, which is how far the setter sits from work Z0. It also copies the active WCS Z into **G59.3 X** and writes the active WCS index (`#5220`, `1`–`6` for `G54`–`G59`) into **G59.3 Y**. All three are saved in the controller and survive restarts. Nothing else uses G59.3.
- **A tool change shifts Z0 by the length difference, in every WCS.** A tool that sticks out Δ further touches the setter with the spindle Δ higher, and that moves the stock top Δ in every work coordinate system alike. **Measure tool** works out Δ = (new setter trigger − R) − active WCS Z once, before it writes anything, sets **active WCS Z = new setter trigger − R** first, then adds Δ to the Z of every other WCS of `G54`–`G59` (X and Y stay). So work Z0 moves Δ with the tool and stays on the stock top for the new tool, and so does every other WCS whose Z0 was set with the tool just replaced: after a `G55` setup with tool changes, `G54` Z0 is still right. A WCS that was never set moves by Δ too (from 0), as does one whose Z0 was set with a tool later changed without Measure tool, which stays as wrong as it was.
- **The interlock catches a stale, wrong-WCS, or missing reference.** Measure tool switches the spindle off, goes up to Z −5, then stops with **ALARM 5** after moving 0.1 mm further up, and does nothing else, if:
  - the active WCS is outside `G54`–`G59`;
  - work Z0 was changed after the last reference (the Axes widget's Z0 button, the console, the pendant's Probe-Z, the EL400's ABS zero or preset), so the active WCS Z no longer equals the copy in G59.3 X;
  - the stored reference belongs to a different WCS (G59.3 Y does not equal `#5220`) or no reference was ever stored.
- **The setter lock.** A setter that never triggers would let a setter search drive the tool into it at F800. So the four buttons that search for the setter (**Z zero + setter reference**, **Setter reference with current tool**, **Measure tool** and **Setter check**, also Measure in the M6 panel) stay off until a **Setter press test** has passed. The widget saves the verified state per port and writes a volatile FluidNC marker (`#<_cncjs_setter_ok>`) so it survives page reloads, socket reconnects, and port close/reopen without re-testing—while still invalidating on controller reset, homing (`$H` / `Home`), controller reboot (volatile marker lost), port switch, failed press test, or an aborted setter search.
- **XY zero comes from the trigger plus the tip radius.** The Zero tab's XY, X and Y routines set the active WCS (`G54`–`G59`) X/Y from the latched trigger (`#5061`, `#5062`), plus or minus half the **effective tip diameter**: the size the ball acts as when the probe triggers, a little under its real size because the stylus bends first. They preserve `G20`/`G21` and never touch Z, G59.3 or the tool length offset.
- **Long tools.** All XY travel happens at Z −5. The setter search starts from the swap height, Z −85, so the head never moves fast toward the setter. A tool fits if its tip is still above the setter with the spindle at −85. The 13/32 jobber drill in its chuck (about 184 mm below the spindle nose) cleared it by 111 mm.
- **M6 in a program only pauses.** CNCjs shows a banner; the widget shows an M6 panel with **Go to tool change**, **Measure tool** and **Resume program**. That needs CNCjs's Tool Change Policy on **Ignore M6 commands**, which the Probe widget sets itself.
  - The fully automatic CNCjs tool-change mode ("Manual Tool Change (Custom Probing)") is not used. CNCjs 1.11.5 erases its custom probe commands every time a CNCjs page loads (reproduced three times). After that, a tool change would silently skip the measurement.
  - "Send M6 commands" is not used either. FluidNC 4.1.1 with `NoSpindle` acknowledges a sent `M6` in about 0.5 s and carries on, so the program never stops for the swap.
- **The safety logic is in the G-code.** The interlock, the latched trigger height, the tap gates, and the `G20`/`G21` save/restore run in the controller. The widget prompts, follows each step, verifies the volatile setter marker, and reads the result. (The fallback macros in Appendix C keep the simpler `G21`/`G54`-only core.)

## 2. One-time setup in CNCjs

1. **Connect.** Start CNCjs (`npm run machine`, http://localhost:8001). In the Connection widget, choose **Grbl**, port **COM5**, baud **115200**, then **Open**. Opening COM5 has not reset the controller so far, so homing was kept.

   ![Connection widget](img/fig-connection.png)

2. **Widgets.** Under Manage Widgets, turn on the **Console**, **Grbl** and **Tool** widgets, plus a **Custom Widget** with title `Probe` and URL `/probe/`. Turn off CNCjs's built-in **Probe** widget; the custom Probe widget replaces it. The **Macro** widget is optional; it is only needed for the fallback in Appendix C.
3. **Tool widget.** Only one value matters: **Tool Change Position Z = −5**, and the policy stays on **Ignore M6 commands (Default)**.
   - The pendant's **Safe-Z** and **W-Home** buttons retract to that height, so they stay safe with long tools. The Probe widget doesn't use that height.
   - The field only appears under a "Manual Tool Change" policy. Pick **Manual Tool Change (WCS)** temporarily, set Z to −5 (each field saves when you leave it), then switch back to **Ignore M6 commands (Default)**. The value is kept.
   - The Probe widget also sets the policy to **Ignore M6 commands**, but only when it joins or reopens the port and when a program starts or resumes. Don't leave the policy on Manual for it to catch.

   ![Tool Change Z](img/fig-tool-z.png) ![Tool widget policy](img/fig-tool.png)

4. **Probe widget.** Open the **Tool change** tab. The top line shows the port and state; under it the touch indicator reads **No touch**. Under **Setup**, the line **M6 policy: Ignore M6** means the widget set CNCjs's Tool Change Policy to **Ignore M6 commands** and read it back.
   - The line shows the widget's last check, not the live value. A policy changed in the Tool widget afterwards doesn't show until the next check.
   - If CNCjs held another policy, a note says so and that the widget changed it.
   - Any other value, **unreadable** or **not read yet** keeps **Resume program** locked at an M6. Before a job, set **Ignore M6 commands (Default)** in the Tool widget, then close and reopen the port in the Connection widget so the widget checks again. Never reopen the port while a program is paused.

   ![Probe widget, Tool change tab](img/fig-widget-toolchange.png)

   Open **Settings** at the bottom. The defaults are this machine's values; check them once:

   | Tool change setting | Value |
   | --- | --- |
   | Setter X (mm, machine) | −531.006 |
   | Setter Y (mm, machine) | −150.781 |
   | Travel Z (mm, machine) | −5 |
   | Swap Z (mm, machine) | −85 |
   | Setter search (mm) | 265 |
   | Setter search feed (mm/min) | 800 |
   | Stock search (mm) | 20 |
   | Stock search feed (mm/min) | 150 |
   | Slow touch feed (mm/min) | 30 |
   | Back-off (mm) | 2 |
   | Tap gate (mm) | 5 |
   | Tap gate feed (mm/min) | 10 |

   ![Probe widget settings](img/fig-widget-settings.png)

   Then open the **Zero** tab; its Settings show the Zero values:

   | Zero setting | Value |
   | --- | --- |
   | Effective tip diameter (mm) | **2.903** |
   | XY retract (mm) | 10 |
   | Fast find (mm/min) | 150 |
   | Slow find (mm/min) | **30** |
   | Retraction (mm) | 2 |

   Settings are kept in the browser. If this browser ran an older version of the widget, its saved values are kept: check that **Effective tip diameter** reads 2.903 and **Slow find** reads 30. The tip diameter is calibrated at the Slow find feed (Appendix B).

5. **Reference panel.** No setup. It fills in by itself once the machine is Idle: **Work Z0 (G54–G59 Z)** for the active WCS, **Setter reference R (G59.3 Z)**, **Setter trigger (Z0 + R)** and **State**. The drawing above them shows where the setter sits relative to the stock top, and **All work offsets** lists the Z of `G54`–`G59`.
6. **Check the setup** with **Status** (Tool change tab, Checks). It moves nothing and prints the probe pins and offsets in the console. It has to show exactly these pin lines and `TLO:0.000,0.000,0.000`.

   ![Status output](img/fig-console-status.png)

## 3. Prechecks (start of the day, and after any reset, reconnect or alarm)

- [ ] **Homed since power-up.** FluidNC starts in Alarm until homed. Press **Homing**; never use **Unlock** in place of homing after a power cycle.
- [ ] **CNCjs state:** the header shows **Idle**. In the Grbl widget's Modal Groups, check your active work coordinate system (**G54**–**G59**), **Absolute (G90)**, and units (**G20** or **G21**). The widget preserves `G20`/`G21` and writes to the active WCS (`G54`–`G59`).

  ![Grbl widget modal groups](img/fig-grbl.png)

- [ ] **Tool Change Policy:** the Tool widget shows **Ignore M6 commands (Default)**, and the Probe widget's **Setup** reads **M6 policy: Ignore M6**.
- [ ] **Reference panel:** **State** reads **OK** once a reference exists, and there is no tool length offset (TLO) warning. **Unknown** means it was not read yet: click **Status**.
- [ ] **Setter top is clean.** A chip on the button adds its thickness one-for-one to the next tool length.
- [ ] **Setter press test**, after power-up, reset, or homing, before any setter search. Run it over the setter, e.g. right after **Go to tool change**, which is always available. It switches the spindle off first and preserves `G20`/`G21`.
  - The Setup line shows **Setter: not verified** and the note "Run the Setter press test first: the buttons that search for the setter stay off until it passes." The four setter buttons are greyed out.
  - Click **Setter press test**. Z moves to machine −12 at the current XY (down from the top, up from the swap height), then creeps up. The prompt says "Press the setter plunger now. Z creeps up for about 30 s; no press = ALARM 5." (In practice the creep lasts about 25 s.)
  - Press the setter plunger once and hold it until Z stops. The prompt changes to "Setter triggered." and the line next to it reads **Touch detected: Toolsetter**.
  - **Setter: passed** with "Setter press test passed: the toolsetter stopped Z." The setter buttons turn on.
  - **Setter: failed** with "That was the 3D probe, not the setter." and "The 3D probe stopped Z, not the setter, so the setter is not proven." A bumped stylus stops the creep too. Run it again pressing only the setter plunger.
  - **Setter: failed** after ALARM 5: "ALARM 5 means the setter did not respond: do not measure tools until it is fixed." A setter that never triggers would let the next measurement drive the tool into it at F800.
  - **Setter: not verified** with "The press test ended without an alarm, but the widget did not see which input fired": the widget sees status only about every 250 ms. Run it again, holding the plunger until Z stops.
  - Reloading the page, reconnecting the socket, or closing and reopening the port shows **Setter: verifying…** briefly while the widget confirms `#<_cncjs_setter_ok>` on FluidNC and returns to **Setter: passed** if the controller has not rebooted. The setter goes back to **not verified** on controller reset, homing (`$H` / `Home`), controller reboot, switching ports, or when an alarm, Stop, error or lost connection ends a step **after its setter search was sent**. An alarm before the setter search leaves it **passed**: Measure tool's interlock alarm and Z zero's tap-gate alarm both come first.

  ![Setter press test](img/fig-widget-press.png)

- [ ] **Setter check** (weekly, or when in doubt): with any tool in, click **Setter check**. It touches the setter three times and changes no offsets. The three slow `PRB` Z values in the console must agree within **0.01 mm**.
  - End mill, 2026-12-06: −347.038 three times.
  - Jobber drill in its chuck, 2026-12-07: −196.181, −196.175, −196.175.

  ![Setter check output](img/fig-console-check.png)

The 3D probe has no separate daily test. **Z zero + setter reference** tests it right before it probes, through the tap gate in step 2 below, and the Zero tab's connection test does the same for XY.

## 4. Set up a job

**Step 1. XY zero (optional), Zero tab, 3D probe.**

1. Put the 3D probe in the spindle, **spindle off**, probe cable plugged in.
2. On the **Zero** tab pick **XY**, **X** or **Y**, then the **Corner**: **BL**, **TL**, **TR** or **BR** (bottom left, top left, top right, bottom right, seen from above). For X or Y alone, the corner says which edge and from which side. The picture shows where the probe goes.
3. Jog the stylus **outside the corner**, about **5–10 mm from each face**, with the ball **below the stock top**. The X and Y searches are 30 mm long.
4. Click **Probe**. A checklist opens (**Probe - XY Touch**, etc.). For any corner other than BL it warns "Warning - Probing … corner. Verify this is correct before starting."
5. **Connection test** (on by default): gently push the probe needle until the indicator turns green and reads **Touch detected: Probe**. Only then is **Start probe** enabled. Click it. **Cancel** closes the checklist.
6. The probe touches each face fast, backs off 2 mm, then touches it slowly at F30. Work X and/or Y is set from the slow trigger plus or minus the tip radius. Z, G59.3 and the TLO are not touched. The head stays at its Z, 2 mm off the last face.

![Zero tab](img/fig-widget-zero.png)

**Step 2. Z zero + setter reference (3D probe only).** Never run it with a cutter: a cutter doesn't trigger on the stock and would plunge into it. It needs **Setter: passed**.

1. Put the 3D probe in the spindle, with the **spindle off**, and plug in the probe cable.
2. Jog over a flat spot of the stock top, **3–8 mm above** it.
3. On the **Tool change** tab click **Z zero + setter reference (3D probe only)**. The prompt says "Tap the stylus now. Z creeps up for about 30 s; no tap = ALARM 5." **Tap the stylus** sideways once. What should happen:
   - **Tap gate:** Z creeps up until your tap (5 mm at most). The prompt changes to "Tap seen: probing the stock, then the setter." No tap, or the probe is unplugged: ALARM 5 and nothing else moves. Don't keep the stylus deflected: the next probe move refuses to start while it reads touched (ALARM 4).
   - If the toolsetter fires during the tap gate instead, the widget stops the step (feed hold) before the stock search, because the probe was not proven.
   - search down at F150 (max 20 mm), back off 2 mm, then a slow touch at F30. The active WCS Z (`G54`–`G59`) is set to the trigger height;
   - up to Z −5, over the setter, down to −85, then a search at F800, a 2 mm back-off and a slow touch at F30;
   - **R** is stored in G59.3 Z, the active WCS Z copy in G59.3 X and the active WCS index (`#5220`, `1`–`6`) in G59.3 Y; up to −5.
4. Check the result: the message "Work Z0 and setter reference stored." and the Reference panel's **State OK**, with the new **Work Z0** (labeled with the active WCS, e.g. `Work Z0 (G54 Z)`) and **Setter reference R (G59.3 Z)**.
   - Example from 2026-12-07, with the probe held in the drill chuck: stock trigger −180.594 became G54 Z; setter trigger −211.238; G59.3 = −180.594, 1, −30.644, so the setter trigger was 30.644 mm below the stock top. The day before, 14 mm further along X, it was 30.681; with the widget, 30.650. Stock that isn't perfectly flat moves R by a few hundredths.
   - In the console, `PRB` lines can appear one line below the command that caused them. That is just CNCjs's console ordering.

![Tap prompt](img/fig-widget-tap.png)

**Step 3. First cutter.**

1. Click **Go to tool change**. The spindle stops, Z goes up to −5, the head moves over the setter and down to the swap height −85. The prompt says "Swap the tool, then Measure."
2. Swap the probe for the cutter. Unplug the probe cable or put the probe somewhere it can't get knocked.
3. Click **Measure tool**. What should happen:
   - the interlock check;
   - over the setter, down to −85, then a search at F800, a back-off and a slow touch at F30;
   - the Z of every WCS `G54`–`G59` moves by the length difference, the active WCS Z is set to the new setter trigger − R, the interlock copy is refreshed, and the head goes up to −5.

   At the top of the console you'll see `G91 G38.2 Z0.1 F10` followed by `ok`. That line sits inside the interlock. The controller acknowledges it and skips it when the reference is valid.
4. Check the result: "Tool measured: work Z0 in every WCS (G54-G59) moved with the tool length." The Reference panel shows **Previous work Z0**, **New work Z0** (labeled with the active WCS) and "The new tool is … mm longer/shorter than the previous one." **State** must read **OK**. A longer tool makes work Z0 higher (less negative); a shorter one makes it lower. The panel also says how much longer or shorter the next tool can be and still be measured. Live examples (in G54, before cncjs-probe 0.2.4 also moved the other WCSs):

   | Day, R | Tool in | Setter trigger | New G54 Z |
   | --- | --- | --- | --- |
   | 12-06, R −30.681 | 3D probe (reference) | −289.925 | −259.244 |
   | 12-06 | End mill, 57.11 mm **shorter** than the probe | −347.038 | −316.356 (≈ −347.038 + 30.681) |
   | 12-07 | 13/32 jobber drill in chuck, 150.86 mm **longer** than the end mill | −196.181 | −165.500 (≈ −196.181 + 30.681) |
   | 12-07, R −30.644 | 3D probe in the drill chuck (reference) | −211.238 | −180.594 |
   | 12-07 | Jobber drill, re-seated in the chuck | −196.056 | −165.412 (≈ −196.056 + 30.644) |

   `≈` because FluidNC adds the unrounded values and shows three decimals, so a hand sum can be off by 0.001.

   Measuring the same tool a second time changed G54 Z by 0.000.

![Measure result](img/fig-widget-measured.png)

![Measure tool, console](img/fig-console-measure.png)

**Step 4. Accuracy check** (first job of the day, or whenever a result looks wrong):

1. Jog the cutter over the spot that Z zero probed and send `G0 Z10`. That leaves room if Z0 turned out wrong.
2. Jog down in small steps until the tool is about 1 mm above the stock.
3. Slide paper of known thickness under the cutter. Step Z down **0.01** at a time until the paper just drags.
4. **Work Z** (Axes widget, or the EL400) should read the paper thickness within about **0.02**. With 0.06 mm paper it read 0.068, an error of 0.008 mm, both times: the end mill on 2026-12-06 and the 184 mm jobber drill on 2026-12-07.

![Axes widget during the paper test](img/fig-dro-paper.png)

**Step 5. Run the program.**

## 5. Tool change during a program (M6)

When the program reaches `M6`, CNCjs pauses and shows the banner below. Wait until the CNCjs header reads **Idle** before any step: without a `%wait` before the `M6` (end of this section), the pause comes while the previous tool is still cutting.

![M6 banner](img/fig-m6-banner.png)

The Probe widget's Tool change tab shows the panel **Program paused at M6 (…)** with "Go to tool change, swap the tool, then Measure tool. Resume program unlocks once the new tool is measured with the reference OK."

1. Click **Go to tool change** in the panel.
2. Swap the tool.
3. Click **Measure tool**. Check the Reference panel: **New work Z0** changed by the length difference, and **State OK**. The panel says "Tool measured. Check the new work Z0, then Resume program."
4. Click **Resume program** once the header reads **Idle**.

![M6 panel](img/fig-widget-m6.png)

**Resume program** stays off until a Measure finished in this pause with the reference OK. Clicking Go or Measure again, a failed line, Stop, an alarm, a reset or a Zero routine lock it again. **Z zero** and **Setter reference** are off while a program is paused.

It also stays off unless the Setup line reads **M6 policy: Ignore M6**. With another policy, or one that could not be read, the panel says "this pause is not the widget's to resume: stop the program in CNCjs." Stop the program, set the policy (see the troubleshooting table), and restart the job from that tool change.

CNCjs's own **Resume** (▶) in the toolbar above the visualizer is **not** gated: it resumes whether or not the new tool was measured. Use **Resume program** in the widget instead.

![CNCjs toolbar Resume](img/fig-resume-toolbar.png)

The program continues from the head parked at Z −5 over the setter. The widget leaves FluidNC in `G0 G90 G94 G49`, with the prior `G20`/`G21` units and active WCS (`G54`–`G59`) restored, spindle off, feed F30. Check once that your post processor writes:

- `%wait` on its own line before each `M6` (and `M0`), ahead of its `%msg`. CNCjs pauses when it queues the `M6`, up to a planner's worth of moves ahead, while those moves still run. `%wait` holds the stream until the machine is Idle, so the pause comes with the old tool stopped. It has to come before the `%msg`, because CNCjs's `%wait` takes a pending `%msg` as its own hold message.

Then, after each `M6`:

- `M3 S…`, because the tool change switches the spindle **off** and nothing switches it back on;
- `G20`, recommended for inch programs (the widget now saves and restores `G20`/`G21` on every completed step, and recovers `G20` via **Status** if a step aborts, while the fallback macros in Appendix C still leave the controller in `G21`);
- an XY move (`G0 X… Y…`) before any Z move down toward the stock;
- an explicit `F…` on the first feed move, because the tool change leaves the feed at F30.

## 6. Rules

- **Any new Z0 needs a new reference.** If you set Z0 some other way (the Axes widget's Z0 button, the console, the pendant's Probe-Z, the EL400's ABS zero or preset), the Reference panel's **State** turns **Stale** at the next read. Click **Setter reference with current tool** right afterwards, with the *same* tool still in. Otherwise Measure tool stops with the interlock alarm.
- **Z zero + setter reference is for the 3D probe only.**
- **Never start the spindle with the 3D probe in.** The widget only turns the spindle off.
- **Active WCS (`G54`–`G59`).** The widget reads and writes the active WCS (`G10 L2 P0`, `#[5203 + #5220 * 20]`). `G59.1`–`G59.3` are blocked in both UI and G-code because `G59.3` holds the setter reference. (The fallback macros in Appendix C still use `G54` as their active and reference WCS; macro 5 also moves `G55`–`G59` Z by the length difference.)
- **One reference, one WCS; Measure tool moves them all.** The setter reference belongs to the WCS it was stored in, and Measure tool keeps its copy in step with that WCS only. After switching to another WCS (say back to `G54` after a `G55` setup with tool changes) the Reference panel reads **Wrong WCS** and Measure tool would stop with the interlock alarm. Click **Setter reference with current tool** there first: that WCS's Z already matches the tool in the spindle, because every Measure tool moved it too, so no new Z touch-off is needed.
- **A Measure tool stopped after its first offset write** (Stop, an alarm, a lost connection, a reset; the window is the few `G10` lines after the slow touch) leaves the active WCS Z set but its copy in G59.3 X not, so the Reference panel reads **Stale** and Measure tool refuses to run again instead of moving the other WCSs twice. The other WCSs may or may not have moved by then: re-zero any you will use, then **Setter reference with current tool** in the active one.
- **Don't edit G59.3 by hand.** It holds the setter reference.
- **After any alarm:** Unlock, then click **Status** right away, before any jog, MDI line or other step. An alarm in the middle of a step can leave relative mode (`G91`), a probe motion mode (`G38.2`), or `G21` (if the machine started in `G20`) active; **Status** restores `G94 G90 G49`, switches back to `G0`, and restores `G20` when recovering from an aborted `G20` step.
- **Don't Resume until the machine reads Idle.** A Resume pressed while the previous tool is still cutting runs the next section on that tool.
- **Stop** (red, while a step runs) clears the rest of the step and puts the machine in feed hold. Resuming from the hold finishes the motion that was running, e.g. a setter search going down: to abort it, use **Reset** in CNCjs. Afterwards: Unlock if needed, then **Status** (it restores `G90`—and `G20` if the stopped step started in inches—and switches back to `G0`; the stopped step may have left `G91` or `G38.2`), then the **Setter press test** again if the Setup line shows **Setter: not verified**.

## 7. Troubleshooting

When a step does not finish, the widget's message says why, "… did not finish.", what it most likely means, and "Unlock if needed, then run Status before any jog, MDI line or other step." Do that.

The interlock alarm (first row) looks like this in the console:

![Interlock alarm](img/fig-interlock.png)

| What you see | Meaning | Fix |
| --- | --- | --- |
| Measure tool: "ALARM 5 right after the interlock (head at machine Z -4.9) means work Z0 changed after the reference, or none is stored" | Interlock: work Z0 changed after the last reference, the stored reference belongs to a different WCS (`Wrong WCS`), the active WCS is outside `G54`–`G59`, or no reference was ever stored. Offsets unchanged. The setter search was never sent, so the setter stays **passed**. | Unlock, Status. Switch back to the reference WCS (or a valid `G54`–`G59` WCS), then either run **Z zero + setter reference** again with the 3D probe, or put back the tool that set Z0 and click **Setter reference with current tool**. |
| Z zero + setter reference: "ALARM 5 before the stock was touched means no tap within the gate, or the probe is unplugged or its battery is flat." | Tap gate: no tap within about 25 s. The setter stays **passed**. | Unlock, Status, plug in or change the CR2032, and run it again. |
| Setter press test: **Setter: failed**, "That was the 3D probe, not the setter." | The stylus stopped the creep, not the setter | Run it again pressing only the setter plunger. |
| Setter press test: **Setter: failed**, "ALARM 5 means the setter did not respond: do not measure tools until it is fixed." | The setter didn't respond to the press | Unlock, Status. Check the setter and its wiring before measuring any tool; see Appendix A. |
| Setter reference, Measure or Setter check: "ALARM 5 in a setter search means nothing triggered: check the tool is over the setter, then run the Setter press test." | Nothing triggered within 265 mm of −85: the tool isn't over the setter, or the setter didn't respond. The setter goes back to **not verified**. | Unlock, Status, find the cause, then run **Setter press test**. |
| `ALARM:4` at the start of a probe move; before sending, "An input already reads touched: the probe move will refuse to start (ALARM 4)." | An input was already triggered: setter unplugged, stylus still deflected or resting on something, or chips on the setter | Clear the cause, check the indicator reads **No touch**, then Unlock and Status. |
| "Toolsetter reads touched at rest: setter unplugged or its wire broken. Every probe move will refuse to start (ALARM 4)." | The setter circuit is open: unplugged cable or broken wire | Plug it in or repair it. Probing is blocked until then; see Appendix A. |
| "3D probe reads touched at rest: stylus deflected or resting on something. Every probe move will refuse to start (ALARM 4)." | The stylus is bent over, or touching the work | Jog it clear, check the indicator reads **No touch**. |
| "The toolsetter fired during the tap gate, not the 3D probe, so the probe is not proven: stopped before the stock search." | Something pressed the setter during Z zero's tap gate | The machine is in feed hold: Reset in CNCjs, Unlock if needed, Status, then **Setter press test** (the reset leaves the setter **not verified**), then run Z zero again. |
| "The connection to CNCjs was lost. … did not finish." | The widget's tab lost its connection to CNCjs. The step may still be running in CNCjs. | Check where the machine is and what the console says, then Status before any other step. Run the Setter press test again if the setter reads **not verified**. |
| A jog ends in a soft-limit alarm | The jog target was beyond machine travel (Z runs from −356 to 0), e.g. a 100 mm step | Unlock, choose a smaller step. Homing is kept. |
| "Could not read or set CNCjs's Tool Change Policy …" or "CNCjs Tool Change Policy was … and still reads … after setting it to Ignore M6 commands"; Setup doesn't read **M6 policy: Ignore M6** | The widget couldn't set the policy to **Ignore M6 commands**. An `M6` may not pause the program, and **Resume program** stays locked. | With no program running: set **Ignore M6 commands (Default)** in the Tool widget, close and reopen the port, and check the Setup line. At an M6 pause, stop the program in CNCjs first. |

## Appendix A: degraded modes

### 3D probe out of service

- Tool changes keep working with the stored reference: **Go to tool change** and **Measure tool** only need the setter.
- To set a new Z0 without the probe: zero Z with the cutter (paper test, then the Axes widget's Z0), then click **Setter reference with current tool** with that same cutter still in.
- No XY probing: zero X and Y by hand.

### Setter unplugged or its wire broken

- It is normally closed, so it reads as touched (`T`): "Toolsetter reads touched at rest". FluidNC ORs the two inputs, so every probe move, 3D probe XY included, refuses to start with ALARM 4. That is deliberate: it fails safe.
- To probe XY with the 3D probe anyway, put a normally-closed shunt or parking plug in the setter jack.
- Set Z0 by hand with each cutter (paper test, then Z0), again after every tool change. No tool measuring until the setter works.

### Setter stuck (never triggers)

- The Setter press test fails (ALARM 5), and the setter lock keeps the four setter buttons off.
- XY with the 3D probe still works.
- Set Z0 by hand with each cutter (paper test, then Z0), again after every tool change.
- A Z0 set with the 3D probe only holds for the probe tip, not for a cutter.

## Appendix B: calibrating the effective tip diameter

The ball acts a little smaller than it is, and by how much depends on the feed. Calibrate at the **Slow find** feed (F30), and again if you change that feed.

1. Clamp a gauge block (or a measured parallel) of known width **W** in the vise, its faces along Y.
2. Probe the **left** face from the left: Zero tab, **X**, corner **BL**, then Probe. Note the X of the second (slow, F30) `[PRB:…]` line in the console.
3. Probe the **right** face from the right: **X**, corner **BR**. Note its slow `PRB` X.
4. **Effective diameter = trigger span − W**, where the span is the difference between the two slow `PRB` X values.
5. Enter it under Zero → Settings → **Effective tip diameter**.
6. Check: **X** from **BL**, then **Status**, and note G54 X; **X** from **BR**, **Status** again. The G54 X difference should equal W within 0.01 mm. The last routine leaves X0 on the right face: set X0 for the job again.

From the console instead, one face at a time (here the left face):

```
M5
G21 G94
G91 G38.2 X15 F100
G0 X-2
G38.2 X5 F30
(print,X=#5061)
G91 G0 X-2
G90 G0
```

For the right face use `X-15`, `X2`, `X-5` and `X2`. The `(print,…)` output only shows in FluidNC's WebUI: CNCjs strips comments, so from CNCjs read the `[PRB:…]` line of the F30 touch instead. The last two lines clear the face and leave `G90 G0`; if a line fails, click **Status** instead.

Live result 2026-12-07, WP-500 with its stock M4 × 30 stylus and φ3 ruby ball (mic'd 0.1184″ ≈ 3.007 mm), 0.950″ = 24.130 mm gauge block:

| | Slow triggers (machine X) |
| --- | --- |
| Left face | −268.969, −268.975, −268.975 |
| Right face | −241.938, −241.938, −241.944 |
| Span | 27.033 |
| Effective diameter | 27.033 − 24.130 = **2.903** |
| Check: X0 on the left face, right face reads | 24.1217 at F30 (−0.008); 24.1155 at F75 |

## Appendix C: macro fallback

Use the CNCjs macros only when the Probe widget is unavailable. They keep the original `G21`/`G54`-only probing sequence (macro 5 sets `G54` Z and moves `G55`–`G59` Z by the same length difference, like the widget), and nothing locks the setter buttons, prompts or reads the result: run **6 Setter press test** yourself and read the `$#` lines in the console. Nothing sets the Tool Change Policy either: check that the Tool widget shows **Ignore M6 commands (Default)**.

Without the widget there is no touch indicator, and `[PRB:…:1]` in the console appears for either input. So during macro 6, prove that the setter fired in one of two ways:

- watch FluidNC's WebUI at http://192.168.10.75: its status line shows `Pn:T` while the plunger is pressed; or
- unplug the 3D probe cable first, so that only the setter can stop the creep.

Macro 6's comment says "The Probe widget must show Toolsetter"; with the widget unavailable, use one of these checks instead.

| Widget button | Macro |
| --- | --- |
| Z zero + setter reference (3D probe only) | 0 Z zero + setter reference |
| Status | 1 Probe status |
| Setter check | 2 Setter check |
| Setter reference with current tool | 3 Setter reference |
| Go to tool change | 4 Tool change: go |
| Measure tool | 5 Tool change: measure |
| Setter press test | 6 Setter press test |

**Install once.** Turn on the **Macro** widget. Click **+** once for each macro below. Use these exact names and paste the matching file from [`macros/`](macros) (also printed below). Create them in this order so the list sorts 0–6.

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

**Using them.** Follow the manual with the macro in place of each button. Check after macros 0, 3 and 5 that the `$#` lines show **G59.3 X equal to G54 Z** and **G59.3 Y = 1**. At an `M6`, wait for **Idle**, run 4, swap, run 5, check the `$#` lines, then press CNCjs's toolbar **Resume**.

> Never put `$G` in a CNCjs macro. CNCjs hides the controller's reply to `$G`, so the macro waits forever at that line. If a macro stops partway with no `ok` on the last console line, close and reopen the port in the Connection widget to clear the stuck queue.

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
(Length difference = new G54 Z minus old G54 Z, worked out before any offset is written)
#<_probe_tool_delta>=[#5063 - #5383 - #5223]
(New G54 Z = trigger height minus setter reference, written first: if the macro stops after it)
(G54 Z no longer equals the interlock copy, so the interlock refuses a rerun that would move G55-G59 twice)
G10 L2 P1 Z[#5063 - #5383]
(G55-G59 Z move by the same difference, so their Z0 stays right for the new tool)
G10 L2 P2 Z[#5243 + #<_probe_tool_delta>]
G10 L2 P3 Z[#5263 + #<_probe_tool_delta>]
G10 L2 P4 Z[#5283 + #<_probe_tool_delta>]
G10 L2 P5 Z[#5303 + #<_probe_tool_delta>]
G10 L2 P6 Z[#5323 + #<_probe_tool_delta>]
(Refresh the interlock copy)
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

## Appendix D: validation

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
| Widget M6 panel: Go to tool change → swap → Measure tool → Resume program | G54 Z −165.406 |
| Widget Setter press test | passed: the toolsetter stopped Z |
| Widget Z zero + setter reference | R −30.650 |
| Widget Go to tool change + Measure tool, same tool | G54 Z changed by 0.000 |
| Setter lock | **Setter: failed** kept the four setter buttons off; **Setter: passed** turned them on |
| Trigger-based X zero on the 24.130 mm gauge block (2026-12-07) | right face read 24.1217 at F30, an error of −0.008 mm |
| Sent `M6` with FluidNC 4.1.1 `NoSpindle`, on the machine | acknowledged in about 0.5 s; the program carried on |
| `M6` without `%wait`, CNCjs 1.11.5 with a planner-modelling simulator | banner 3.6 s after the previous resume, while the facing ran another 150 s |
| `%wait` before the `M6`, same simulator | paused at 154 s with the machine Idle |
| cncjs-probe 0.2.1 joining with CNCjs on "Send M6 commands", integration test | policy set back to Ignore M6 commands; Setup reads **M6 policy: Ignore M6** |
| cncjs-probe 0.2.3 in `G20` with reload and `G55` switch, integration test | Zero X (showing `Probing finished: work zero updated.`), Setter press test, Z zero + setter reference, and Measure tool all preserve `G20`; iframe reload re-verifies `#<_cncjs_setter_ok>` back to **Setter: passed**; switching to `G55` shows `Work Z0 (G55 Z)` and **Wrong WCS** |
| cncjs-probe 0.2.4 Measure tool, simulator test with the installed package's blocks | tool A: G54 Z −180, G55 Z −120, Setter reference in `G55`; tool B 3 mm longer, Measure in `G55`: G54 Z −177, G55 Z −117, never-set G56–G59 Z 3, G59.3 −117, 2, −80, `G20` restored; back in `G54` Measure stops with ALARM:5 and writes nothing; Setter reference in `G54` with tool B (no touch-off) then tool C 2 mm shorter: no alarm, G54 Z −179, G55 Z −119 |
| Macro 3 → swap → macro 5, simulator test | G54 Z −180 → −177 and G55 Z −120 → −117 for a 3 mm longer tool, X/Y and G59.1/G59.2 unchanged; G59.3 X follows G54 Z; stopped right after the G54 write, a rerun ends in ALARM:5 with nothing written |
| cncjs-probe 0.2.4 Measure tool in `G54` through real CNCjs 1.11.5, integration test | inactive G55 Z −101.600 → −98.600 for a 3 mm longer tool, shown as `Work Z0 (G55 Z)` after switching to `G55` |
| cncjs-probe 0.2.5 Reference panel through real CNCjs 1.11.5, integration test | setter trigger 3 mm higher and `Δ longer` in the drawing after Measure with a 3 mm longer tool; in `G55` with the `G54` reference the trigger is blank and the drawing says `Reference is for G54` |

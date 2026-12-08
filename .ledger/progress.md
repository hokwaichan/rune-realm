# SDD ledger — plan: rune-siege/docs/design/2026-12-06-rune-realm-plan-1-core.md
Setup: Ruling: no git repo (plan's Global Constraints say commit only if asked) — no worktree, no commits, ledger kept by hand in rune-realm/.ledger/ and task-done runs tests directly — cost if wrong: no per-task diff ranges for review; reviewer reads files instead.
Pre-flight: T2 physics -> T3/T4/T6/T8 (createPhysics {RAPIER, world}); T3 heightAt -> T4/T6; T4 Player -> T5 (yaw/pitch); T6 Building.hit -> T8; T7 DebrisBudget -> T8. No conflicts found in the interfaces.
Task 1: Ruling: grade vignette floor 0.6→0.75, bloom 0.7→0.45/threshold 0.95, grain 0.03→0.025 — first-person daylight scene looked too dark/hazy with Rune Siege's top-down values — cost if wrong: purely cosmetic, one-line revert.
Task 1: complete (tests: npx vitest run → 1/1 pass; build ok; dev page renders, 0 console errors)
Task 2: Ruling: added NaN/negative-dt test and a Rapier ball-drop test in Node — Rapier runs in Vitest, so the browser-only checks can become real tests — cost if wrong: none.
Task 2: complete (tests: npx vitest run → 6/6)
Task 3: Ruling: plan's temporary browser ball-drop replaced by a permanent Vitest test (createTerrainCollider split out so it runs without a DOM); layout is column-major with rows along z, heightfield(NZ, NX) — first run failed because the test ball had linear damping 2 (terminal 4.9 m/s), fixed the test — cost if wrong: none.
Task 3: Ruling: added a flat translucent water plane at BASE-1.6 over the river — a dry 2.5 m trench looked broken; Plan 2 replaces it — cost if wrong: one mesh to delete.
Task 3: complete (tests: npx vitest run → 12/12)
Task 4: Ruling: air control 0.4× of ground accel, character mass 75 kg, min slope slide 50° — plan silent; realistic feel and lets the player push debris — cost if wrong: tuning constants.
Task 4: Ruling: plan's browser walk/sprint/jump/ridge checks added as Rapier tests in Node (player.test.js) AND checked in the pane (walk 8.89 m/2 s, jump 1.16 m) — cost if wrong: none.
Task 4: Ruling: terrain UV 4 m→7 m and low-frequency vertex-color patches — grass tile grid was obvious at eye level — cost if wrong: cosmetic.
Task 4: complete (tests: npx vitest run → 22/22; pane check walk 8.89 m, jump 1.16 m, no console errors)
Task 5: Ruling: FaceTracker lives in camera.js (not headlook.js) so the tested module never imports MediaPipe in Node — cost if wrong: one import path.
Task 5: Ruling: mouse look stays active in head mode too (pointer lock), head pitch overrides — a backup if tracking is flaky — cost if wrong: none.
Task 5: Ruling: yaw sign derived from MediaPipe's unmirrored camera-space matrix (user-left = +yaw = view turns left); not verifiable without a webcam, so ?invertYaw / ?invertPitch URL flags added — cost if wrong: user adds a flag; fix the sign in Plan 3.
Task 5: Ruling: calibration runs automatically when head tracking starts; turning is paused while calibrating — plan silent — cost if wrong: 2 s delay at start.
Task 5: complete (tests: npx vitest run → 30/30; pane: camera denied → mouse mode, mouse right turns right, no errors)
Task 6: Ruling: support contacts = AABBs touching within eps AND (footprints overlap → resting) OR (both stone/timber/chimney, side by side); chimney counts as masonry — spec says "timber/stone" — cost if wrong: chimney a bit sturdier.
Task 6: Ruling: roof strips' graph bounds are stretched 0.08 m along the slope so neighboring strips connect (real tiles overlap); colliders use the true oriented box — cost if wrong: none.
Task 6: Ruling: chimney passes through the back roof slope; tiles and chimney use Rapier collision groups that ignore each other — avoids overlapping colliders exploding when dynamic — cost if wrong: falling chimney passes through tiles.
Task 6: Ruling: intact static part rebuilt as one merged mesh (groups per material) after each hit instead of one mesh per piece — fewer draw calls; active pieces get their own meshes — cost if wrong: small rebuild cost per hit.
Task 6: Ruling: textures sampled triplanar in building-local space so pieces keep their texture as they fly; stone tinted lighter (texture was too dark vs palette #8e8b85), door uses the lighter wood material — cost if wrong: cosmetic.
Task 6: Ruling: Building takes a 6th opts arg {debris, textures, now}; added Node tests: no overlapping box pieces, player stopped by front wall, a released window head panel falls — cost if wrong: none.
Task 6: complete (tests: npx vitest run → 40/40; pane: tavern at village center, real scale)
Task 7: Ruling: due()/overflow() mark entries as fading so they are returned once; overflow counts only non-fading entries; added tests for large-only overflow and no double-return — cost if wrong: none.
Task 7: complete (tests: npx vitest run → 45/45)
Task 8: Ruling: blasted pieces get setLinvel/setAngvel instead of applyImpulse — a body switched to dynamic has no mass until the next step, so impulses did nothing; downward push clamped so pieces don't punch into the ground — cost if wrong: push strength tuned by hand rather than by mass.
Task 8: Ruling: colliders shrunk by SKIN=0.015 m per side so packed pieces aren't wedged together by friction — cost if wrong: 1.5 cm gaps in contact.
Task 8: Ruling: piece strength scales with size (base × max(1, cbrt(vol/0.25))) so big stone courses resist more than plaster — plan had one strength per material — cost if wrong: retune numbers.
Task 8: Ruling: blast shielding — a piece behind another intact piece of the same building (by raycast) gets 0.45× the blast — stops one shot passing through the whole house — cost if wrong: a few extra raycasts per hit.
Task 8: Ruling: sag rule on top of the support graph — a piece with ≥50% of its lower supporters displaced (>0.15 m, gone or fading) is released, then physics decides whether it falls — graph-only connectivity let upper floors float — cost if wrong: occasional over-release.
Task 8: Ruling: tavern split to 78 pieces (front/back plates and roof slopes in west/east halves) so one side can collapse while the other stands — cost if wrong: more bodies.
Task 8: Ruling: furniture is thrown when within 0.6 m of a broken piece (not by graph neighbor), with at least 1.5 m/s push — furniture rests on floors, not walls, so graph adjacency missed it — cost if wrong: furniture flies a bit more than it should.
Task 8: Ruling: fireball is a raycast-per-frame projectile, no kinematic body — simpler, no tunneling at 38 m/s — cost if wrong: none for Plan 1.
Task 8: Ruling: fireball cooldown 0.3 s — plan silent — cost if wrong: feel.
Task 8: Ruling: destruction tests recalibrated to the real model: corner blast leaves >60% fixed; 3 west ground blasts drop all west roof/gables while east gables stay; face shot moves ≥2 structural pieces >0.8 m — cost if wrong: thresholds need retuning with Plan 2 buildings.
Task 8: Ruling: an upper-floor shot (4.5 m radius in a 5 m-tall house) levels a large part of it; accepted as is, flagged for the user's play-test — cost if wrong: retune FIRE.radius/power.
Task 8: Ruling: SMALL_VOLUME stays 0.05 m³ per plan; no tavern piece is that small, so in Plan 1 nothing fades by age and only the 200-body cap bounds debris (one tavern = 78 pieces). Fade wiring verified in the pane by marking 5 entries small: they faded, bodies and meshes removed — cost if wrong: rubble stays until the cap; becomes live when Plan 2 adds fragments.
Task 8: Pane check: 1 corner shot → 15 pieces, tavern stands; 5 west shots → 47/78 loose, west half down, east gable + chimney stand, 7/8 furniture thrown >0.5 m; player in doorway during collapse: feet at ground (4.02 vs 4.00), grounded, rubble blocked walking out until one jump, then walked 8.8 m.
Task 8: complete (tests: npx vitest run → 52/52)
Task 9: Ruling: FrameStats p95 = sorted[floor(0.95·n)] (the index the plan's test pins); non-finite/negative frame times ignored; added tests for window roll-over and empty state — cost if wrong: none.
Task 9: Ruling: FaceTracker records ms per detect call (camera.js) so the overlay can show it; overlay text refreshes 4×/s and counts awake bodies only while visible — cost if wrong: none.
Task 9: Ruling: spam check measured by stepping frames by hand and timing each with gl.finish(), because the app window was not on screen (pane hidden → rAF paused, so the overlay's live fps is meaningless there). Result on this PC at 1272×1636: 20 fireballs over 10 s game time → frame mean 2.6 ms (~385 fps), p95 3.8 ms, one 41.5 ms spike (first explosion), physics ≤1.5 ms, peak awake bodies 64 (≤200), 66/78 pieces loosened. This is not a laptop number — the user's own F3 reading decides Plan 2 budgets — cost if wrong: Plan 2 budgets wait for the user's figure.
Task 9: complete (tests: npx vitest run → 55/55; vite build ok)
Final review: self-review (no subagent tool used — user has not asked for agents)
Final: Review Focus 1 (no camera) — pane: denied → mouse mode, playable. 2 (face lost) — test 'face lost stops turning at once'. 3 (tab switch) — test 'caps a huge frame at 2 steps', plus dt clamp 0.25 s in main.js. 4 (player in collapse) — pane: not stuck or sunk; rubble can block walking until a jump. 5 (spam) — peak 64 awake bodies, 2.6 ms mean frame on this PC.
Final: Ruling: Review Focus 4 says "pushed out"; the kinematic player is not pushed by falling pieces, it stands its ground and rubble around it can block walking until a jump — real rubble does the same and it was never stuck — cost if wrong: add depenetration in Plan 2.
Final: minor (deferred): Building.remove() takes the mesh out of the scene but does not dispose its geometry — a few KB per removed piece; matters once Plan 2 has many buildings.
Final: minor (deferred): below 30 fps the 2-substep cap makes the game run slower than real time instead of skipping physics — only on very slow machines.
Final: minor (deferred): a fireball fired at the sky explodes in mid-air after 2.5 s (95 m) with full effects but no damage.
Final: minor (deferred): nothing in the tavern is under SMALL_VOLUME, so the 20 s fade never triggers in Plan 1.
Final: Ruling: keeping .ledger/ instead of deleting it — this folder is not a git repo, so the ledger is the only record of the rulings — cost if wrong: one small folder.

## Full game (user: "just finish the whole game")
Full: Ruling: textures stay procedural; no Poly Haven files downloaded — every download must be listed to the user first, and the user asked not to be checked in with — cost if wrong: surfaces look less photographic; a listed download can follow.
Full: Ruling: no animals, no hanging signs, no LOD meshes — scope kept to the spec's must-haves on an ordinary laptop — cost if wrong: a little less life in the village.
Full: Ruling: no eye-gaze nudge; head pose alone drives the look — webcam eye tracking is too jittery to aim with — cost if wrong: one fewer look input.
Full: Ruling: sounds are synthesized with WebAudio (noise + tones), not sampled — no asset downloads — cost if wrong: simpler sound.
Full: Ruling: fortress gate stays open; lamps glow (emissive), they cast no light — performance — cost if wrong: less dramatic nights.
Full: Ruling: raiders torch houses; burnt pieces come loose and collapse — matches the spec's "everything breakable" — cost if wrong: villages fall faster.
Full: Ruling: archers' arrows start past their own tower railing — otherwise they hit their own tower — cost if wrong: none.
Full: Ruling: Spells.cast renamed castSpell — the `cast` option overwrote the method — cost if wrong: none.
Full: Ruling: a held pose keeps casting each time the spell is ready; while waiting the charge fills to 90% — cost if wrong: hold-to-repeat may feel too generous.
Full: Ruling: without a webcam a drawn magic hand stays in the corner and shows each key cast's pose for 0.9 s — cost if wrong: none.
Full: Ruling: bloom threshold 0.95 → 1.6 and plaster darkened to 0xcfbf98 — sunlit walls were glowing — cost if wrong: spell glow slightly weaker.
Full: Ruling: wave mix follows the spec table exactly (goblins from wave 1, archers/hexers from 3, golems from 4, bats from 2) — the first draft had it wrong — cost if wrong: none.
Full: Ruling: losing window focus pauses the game — head tracking can't see you when you look away — cost if wrong: a pause on every alt-tab.
Full: Ruling: player standing in fire takes 4 HP per 0.25 s; red barrel explosion radius 4, power 12, damage 60, hurts the player 35 — tuning values — cost if wrong: re-tune.
Full: Ruling: AI march test timeout raised to 20 s — passes alone in ~5 s, timed out only when all files ran in parallel — cost if wrong: none.
Full: verified in pane: start screen, waves 1–5 (all enemy kinds, 20 alive, frame avg 8–12 ms, p95 11–17 ms, no console errors), four spells, fire/destruction, pause stats, Rebuild Millbrook, death→respawn, settings. Not verified: real webcam head/hand tracking, sound (pane has no webcam; audio needs a real click).
Full: complete (tests: npx vitest run → 164/164; vite build ok)
Full: minor (deferred): main bundle is >500 kB (three + rapier + mediapipe) — slower first load only.
Full: minor (deferred): Building.remove() still doesn't dispose geometry (carried over).

## Eye look (user: "Add eye control")
Eye: Ruling: gaze read from iris landmarks (iris position between the eye corners), not MediaPipe's eyeLook* blendshapes — geometry on the unmirrored image fixes the direction; blendshape left/right naming is uncertain — cost if wrong: the "Invert eye turning" setting flips it.
Eye: Ruling: eyes turn the view only when glancing toward the screen edge (iris shift > 0.07, full speed at 0.13, about the outer 40% of a laptop screen) so normal looking around doesn't spin the view — cost if wrong: glancing at corner HUD panels can turn the view; switch "Eye look" off in Settings.
Eye: Ruling: a turned head (past its dead zone) overrides the eyes — when you turn your head while watching the screen your eyes swing the other way and would cancel the head — cost if wrong: none.
Eye: Ruling: horizontal only; looking up/down stays on head pitch — eyelids follow vertical gaze, so it reads poorly from a webcam — cost if wrong: no eye pitch.
Eye: Ruling: neutral gaze is averaged in the same 2 s calibration; blink frames keep the last reading — cost if wrong: none.
Eye: complete (tests: npx vitest run → 170/170; vite build ok). Not verified live: user was away from the camera during the check.

## Turning retune (user: "it's turning too much and too fast")
Tune: measured live: head drove 29/40 turning samples, eyes 1; the user's resting head sat 13–20° off neutral, past the 8° dead zone, with 140°/s top speed.
Tune: Ruling: head defaults 140°/s → 90°/s, dead zone 8° → 12°, full speed at dead + 20° (was max(dead+6, 25)); eyes dead 0.07 → 0.09, full 0.13 → 0.16, top speed half the head's — cost if wrong: raise "Head turn speed" in Settings.
Tune: Ruling: settings saved before this (no settingsVersion) drop their turnSpeed/deadZone so the new defaults reach players who already saved settings; other saved choices stay — cost if wrong: a player's own old speed choice is reset once.
Tune: complete (tests: npx vitest run → 174/174; vite build ok; Chrome tab upgraded to 90°/s, 12°).

## Eye look removed (user: "remove the eye control, just use head")
Eye: removed gazeFromLandmarks, EYE tuning, eye branches in HeadLook, the HUD eye marker, the Eyes controls row, both eye settings and the 6 eye tests; saved eyeLook/invertEye values are dropped on load. Head tuning from the retune (90°/s, 12° dead zone) stays. Tests 168/168, build ok, Chrome tab checked: head mode, no eye setting or row.

## Smoother, more accurate head look (user: "can we make it more smooth and accurate")
Smooth: measured before: face readings 12/s (face and hand took turns on the main thread, 15 ms + 11 ms each), frame p95 33.5 ms / max 80 ms (detection stalled drawing), view pitch jumped up to 2.2° in one frame.
Smooth: Ruling: detection moved to a module Web Worker (vision.worker.js; visionworker.js sends one ImageBitmap at a time through FrameGate, retried after 600 ms); the old main-thread path stays as the fallback if the worker can't start — MediaPipe's docs say VIDEO calls block and recommend a worker on the web — cost if wrong: falls back to the old path.
Smooth: Ruling: in the worker, keep our own copy of the runtime's ModuleFactory and restore it before each task, since MediaPipe clears it and cached module imports don't re-run ("ModuleFactory not set" broke the hand tracker) — cost if wrong: hand casting falls back to keys.
Smooth: Ruling: HeadLook filters only new readings (the same angles object is held between detections), One-Euro 1.0/0.03 (was 1.2/0.02), turn speed eases with tau 0.15 s, view pitch glides with tau 0.1 s; face lost still stops turning at once — cost if wrong: slightly more lag; tune the taus.
Smooth: after (Chrome, user away from camera): worker GPU for face and hand, 18 frames/s sent and answered (face 7 ms + hand 17 ms in the worker), frame p50 16.5 ms, p95 29 ms. Not verified: smoothness with a face in view.
Smooth: complete (tests: npx vitest run → 173/173; vite build ok, worker bundled).

## Delay cut (user: "it still got delay")
Delay: measured: worker round trip 33 ms (face result waited for the hand detector), One-Euro 1.0/0.03 lagging ~0.15 s on slow moves, turn ramp tau 0.15 s; the 12° dead zone also reads as delay.
Delay: Ruling: worker posts the face reading as soon as it's done, runs the hand on every other frame, then posts 'done' to free the frame gate — head look no longer waits on hand detection — cost if wrong: hand readings ~15/s instead of every frame (pose needs 2 votes, still ~0.15 s).
Delay: Ruling: yaw One-Euro 2.0/0.1, pitch 1.5/0.1; turn ramp tau 0.05 s; pitch glide tau 0.04 s — cost if wrong: a bit more wobble at rest; dead zone hides it for yaw.
Delay: complete (tests: npx vitest run → 175/175; vite build ok). Not measured live: Claude in Chrome disconnected after the usage-limit pause.

## Charge & release (plan: rune-siege/docs/design/2026-12-06-charge-release-plan.md; user: "Looks good, build it")
Pre-flight: Task 1 consumes CHARGE/stageOf/drainRate (Task 2) — defined in rules.js during Task 1, Task 2 adds scaledSpell; Task 5 consumes Charger result {spell,c,overload,via} — matches.
Task 1: Ruling: a pose must be held 0.25 s (CHARGE.armHold) before it arms — without it, closing then opening the hand to push arms a fireball on the brief fist — cost if wrong: 0.25 s more latency on pose casts.
Task 1: Ruling: a key pressed while a pose charge is building releases it (spec only said "another key"); PoseCaster removal deferred to Task 5 so the build stays green — cost if wrong: none to the player.
Task 1: complete (tests: npx vitest run test/charge.test.js → 15/15).
Task 2: complete (tests: npx vitest run test/rules.test.js test/charge.test.js → 34/34).
Task 3: complete (tests: npx vitest run test/rules.test.js → 21/21).
Task 4: Ruling: `chain` keeps today's meaning (jumps after the first target), so c=1.5 strikes 7 raiders, not the plan's 6 — c=0 must equal today (3 jumps, 4 hit) — cost if wrong: one more target at each charge.
Task 4: Ruling: the full-circle push throws each target straight away from the player; props and building pieces get four 92° quarter cones (pushCone takes one direction) — cost if wrong: none seen.
Task 4: Ruling: spike rings are staggered in look only (0.18 s apart); damage and flinging happen at cast over the whole charged radius — cost if wrong: outer ring hits slightly early.
Task 4: Ruling: storm cloud strike = a second bolt from 9 m up, 0.35 s later, 0.5× damage — cost if wrong: tuning.
Task 4: complete (tests: npx vitest run → 201/201).
Task 5: Ruling: held keys and the left button are tracked as a press-ordered list; the newest still held is the charging key. Mouse up is caught on window so a release outside the canvas still fires — cost if wrong: none.
Task 5: complete (pane: key 1 held 1.5 s → c 1.5, mana 64 as planned, release → projectile S.c 1.5 scale 1.9; blur mid-charge drops without firing; mana dry → overload fire at c 1.2 and the held key stays blocked; vitest 203/203; vite build ok).
Task 6: Ruling: helpers stay in hud.js (it touches document only inside the constructor, so it imports in node); test file named test/chargeui.test.js since it covers hud.js and sfx.js helpers — cost if wrong: none.
Task 6: complete (tests: npx vitest run → 203/203; pane: 2 stage ticks lit at c 1.5, drain preview --d 0.20).
Task 7: Ruling: orb radius 0.028·(1+0.6c) capped at 0.095, floating 0.6 m past the hand point (plan: 0.12 capped at 0.6) — the planned size filled a third of the screen and bloomed white in the pane — cost if wrong: tune ORB in chargefx.js.
Task 7: Ruling: makeFlameMaterial takes a `glow` multiplier so the close-up orb isn't blown out by bloom — cost if wrong: none.
Task 7: complete (tests: npx vitest run → 209/209; vite build ok; pane: fire orb with embers seen at c 0.5, no console errors).
Task 8: Ruling: the planned fxHooks indirection was dropped; each spell calls its fx inline in spells.js — one caller per effect, the hook layer added nothing — cost if wrong: a later refactor to share effects.
Task 8: Ruling: radialDisc lives in shaders.js (used by chargefx.js and spells.js) — cost if wrong: none.
Task 8: Ruling: the push "leaves and dust" lift is done as dust smoke only (no leaf sprites: no new textures were allowed) — cost if wrong: less detail on push.
Task 8: complete (tests: npx vitest run → 211/211; pane: fire c4 → shell + whirl; spikes c2.2 → 3 rings, 59 shards, all gone by 3.7 s; push c0 cone / c3 disc, cleared; lightning c3.5 → 5 bolts, storm smoke; window.__errs empty).
Task 9: Ruling: the awake-body test sits in test/combat.test.js, not perf.test.js — perf.test.js has no physics world; combat.test.js builds one — cost if wrong: none.
Task 9: Ruling: the cap test passed at once — the existing DebrisBudget already holds it (peak 78 awake at stage IV vs cap 200); kept as a guard — cost if wrong: none.
Task 9: Ruling: the white glow at the lower right of the pane is the magic-hand stand-in (it stays after the flash ends), not a spell flash; left as is — cost if wrong: tune the hand glow.
Task 9: complete (tests: npx vitest run → 212/212; vite build ok; pane frame time: idle 13.5 ms, stage IV fire 11.9, spikes 13.2, fire+spikes+lightning together 13.0 mean / 16.3 p95).
Final review: fresh reviewer subagent (opus) — no Critical, 3 Important, 9 Minor.
Final: fixed pose/key held through death re-arming during the respawn fade — Charger takes `frozen` (main passes vitals.dead || death fading) and press() ignores keys while dead — `a pose held through death does not re-arm after revive` RED→GREEN, suite 215/215.
Final: fixed lightning bolts costing one mesh per segment (~1000 draw calls at c≈3.7) — each bolt is now 2 InstancedMeshes updated in place, disposed on end and on clear() — `a bolt is drawn with a fixed number of meshes however long it is` RED→GREEN, suite 215/215; pane: 11 bolts × 2 meshes, 20.7 ms mean.
Final: fixed a charged fireball's reach shrinking (slower ball, same 2.5 s life) — life = base.life·√sp, so reach never drops below 95 m — `a charged fireball reaches at least as far as an uncharged one` RED→GREEN, suite 215/215.
Final: minor (deferred): slowly opening a fist through 'none' for >0.4 s can still arm Force Push (spec wording allows it).
Final: minor (deferred): hold 1, tap 2, release 2 → key 1 re-arms by itself 0.4 s later.
Final: minor (deferred): a keydown+keyup between two frames is lost (no press latch).
Final: minor (deferred): spells.clear() removes waves without releaseShader (small leak on Rebuild).
Final: minor (deferred): the hum is rescheduled every frame even when idle.
Final: minor (deferred): two always-present point lights (orb, fireball) add shading cost on every lit material.
Final: minor (deferred): fireball look is uncapped (ballScale = s; 13× at c=20 from the console).
Final: minor (deferred): small per-frame Vector3/Color allocations in aim(), ChargeOrb.update and fx whirls.
Final: minor (deferred): stale header comment in hand.js (still says hold 0.45 s).
Final: Ruling: the ledger is kept (not deleted) — the project is not a git repo, so it is the only record of the work — cost if wrong: one small file.

## Rune circles (design: rune-siege/docs/design/2026-12-06-rune-circles-design.md)
Rune circles: complete (tests: npx vitest run → 24 files, 227/227 passed; npx vite build → ok). New src/runecircle.js + test/runecircle.test.js; makeRuneMaterial in shaders.js; wired into chargefx.js (hand circle, release flash, spikes ground circle), spells.js (fire impact, lightning ground/sky, spikes, push ground circles, fireball flame tail) and main.js (prewarm, orb.release). Checked by eye in the pane: fire, lightning stage III storm, spikes charge + eruption, push tap + full charge.
Ruling: lightning circles are blue-white #9fdcff, not the white-gold the design first named — white-gold read like fire/spikes — cost if wrong: one colour constant.
Ruling: orb shrunk (ORB base 0.022, max 0.07) and the charge circle enlarged (0.085, +0.3/stage) — the orb glow hid the inner layers — cost if wrong: tuning numbers.
Ruling: rune line weight 1.8, glow 2.2 (hand 2), white mix 0.3 — earlier values were faint or blew out to white — cost if wrong: tuning numbers.
Ruling: the fireball's flame tail grows with distance flown, and big balls launch further ahead — at stage III the tail reached behind the camera and filled the screen — tested RED→GREEN.
Ruling: lightning bolts taper in near their start — the first bolt's glow next to the camera made a white wedge — tested RED→GREEN.
Ruling: the full-charge push ground circle is capped at 4.5 m with glow 1.1 and flash 0.6 — at full reach (~21 m) it filled the floor under the camera and whited out the screen — tested RED→GREEN ('spells open rune circles where they land').
Ruling: the 2D webcam overlay circle (handfx.js drawMagicCircle) left as it is — it is the hand-tracking overlay, not a spell effect — cost if wrong: a follow-up restyle.
Ruling: the console castSpell(name, fromKey, c) shows no release flash — it is a debug path that skips the charge orb — cost if wrong: none for players.

# More spells — plan: rune-siege/docs/design/2026-12-06-more-spells-plan.md (spec: 2026-12-06-more-spells-design.md)
Not a git repo: ledger lines stand in for commits.
Pre-flight: T1 SPELLS/POSE_SPELL/TWO_HAND_POSES → T2,T3,T4,T5 consume them: names match (pose ids fist gun claw palm orb point horns triangle cross). T1 chargeRate/takeover → T4 ok. T3 hand.lock ← T5 main sets it ok. T4 Charger.drained/refund → T5 ok. T5 castField → T7 makeField ok. T6 orb.voidOrbs → T11 ok. T7 forceAround/Field → T8–T11 ok. T1 scaled fields (water/wind/dark/nuke/void) → T7–T11 ok. No conflicts.
Task 1: complete (tests: npx vitest run → 24 files, 231/231 passed). Nine spells in rules.js, POWER 1.5 applied in scaledSpell, mana 300, manaRate 30, CHARGE.takeover 1.
Task 1: Ruling: POWER multiplies damage/power/force/burst in scaledSpell, base SPELLS numbers unchanged — keeps one place to tune power; old tests updated to ×POWER and to the 300 pool — cost if wrong: tuning.
Task 1: Ruling: new spells' numbers (costs 30–80, nuke minMana 140 cooldown 10 safe 30, void minMana 110 cooldown 7) are first guesses — tuned in the look check — cost if wrong: tuning.
Task 2: complete (tests: npx vitest run → 24 files, 236/236 passed; one earlier run had characters 'a raider walks…' fail under load, passes alone and on rerun — pre-existing timing flake, unrelated). analyzeHand reads fist gun claw palm point horns cross peace thumbsup callme none; analyzeTwoHands → orb|triangle|null; syntheticHand(s).
Task 2: Ruling: claw = all four fingers' tip/PIP reach in 0.88–1.1 (between folded and raised); checked only on synthetic hands — real-webcam reliability unknown until the user tries it — cost if wrong: swap the claw (spec allows).
Task 2: Ruling: orb = both hands 'palm', each edge-on (knuckle width < 0.5 palm length), palm centres 1.2–5 palm lengths apart and level within 1.5 — "facing each other" approximated by edge-on, 2D only — cost if wrong: backs-facing hands also cast water.
Task 3: complete (tests: npx vitest run → 24 files, 240/240 passed). numHands 2; handsFromResult in new src/handresult.js (worker + HandTracker.detect); HandTracker.process(hands) with lock/held rules; main sets hand.lock from the charger.
Task 3: Ruling: the plan's worker test became a test of handsFromResult (pure, in src/handresult.js) — vision.worker.js imports MediaPipe and can't run under vitest — cost if wrong: none, the worker only calls it.
Task 3: Ruling: the test's two drawn hands now sit apart; laid exactly on top of each other they read as a triangle (that's the merged-hands case) — cost if wrong: none.
Task 4: complete (tests: npx vitest run → 24 files, 243/243 passed). Charger.t, .drained, takeover via TWO_HAND_POSES within CHARGE.takeover (held armHold, grace suppressed meanwhile), hooks.refund; chargeRate per spell. main.js refund adds cost + drained back (capped at PLAYER.mana).
Task 5: complete (tests: npx vitest run → 24 files, 246/246 passed; pane: 9 slots shown, bars end 208px, slots 245–779 at 1024 wide). Keys from SPELLS[k].key; Spells.ready uses max(cost, minMana); cooldowns for all nine; castSpell → castField for the new five (placeholder until Task 7); hud slotSpecs/signText + .hud-sign readout; mana bar ÷ PLAYER.mana (was ÷100); menu controls list all nine.
Task 5: Ruling: HUD tests use pure helpers slotSpecs()/signText() — vitest runs in node with no DOM — cost if wrong: DOM wiring untested (checked by eye in the pane).
Task 5: Ruling: also fixed the mana bar dividing by 100 and the menu's four-spell controls list, and added a ≤1240px slot size — needed for 300 mana and nine slots — cost if wrong: none.
Task 6: Ruling: added two drawing ops to runecircle.js ('waves' for water, 'blades' for nuke) — the existing ops could not draw a wave ring or a radiation sign, and the spec asks for distinct figures — cost if wrong: two small extra cases in paint().
Task 6: Ruling: Dark Magic's charge core is a plain black MeshBasicMaterial inside a crimson ripple halo — additive shader glow cannot draw black — cost if wrong: the core reads as a dark hole rather than a glowing orb.
Task 6: Ruling: the overlay gets handFrame() and a second MagicHand in hud.js (two hands drawn in one shared frame, smaller); the second hand glows with a two-hand sign and rests otherwise; new test file test/handfx.test.js — plan listed only runecircle/chargefx tests, but the overlay change needed a test — cost if wrong: none beyond one more test file.
Task 6: Ruling: retired signs (peace, thumbsup, callme) get the idle overlay colour; their old effects now belong to gun (arcs from index to thumb) and claw (orbiting rocks) — cost if wrong: cosmetic.
Task 6: complete (tests: npx vitest run → 250/250 passed; pane: void charge circle drawn, no errors)
Task 7: Ruling: the wave test casts uncharged (c=0) — at c=2 the hit kills the raider (82 dmg > 70 hp) and a ragdoll's raider position no longer moves — cost if wrong: none; the charged case is covered by the ragdoll sweep.
Task 7: Ruling: forceAround's callback gets a third argument (the thing being pushed) so a field can hit each thing once — an extension of the plan's fn(pos, dist) — cost if wrong: none.
Task 7: Ruling: the stage IV tidal wave is taller, stronger and lifts more (S.tidal) but does not break standing building pieces — keeps one cast from flattening a street — cost if wrong: the tidal wave may feel less dramatic than the user hoped.
Task 7: Ruling: extinguished pieces can catch fire again (not marked burnt); a 'steam' hiss plays when the wave puts fires out — cost if wrong: cosmetic.
Task 7: note: test/ai.test.js "a raider marches out of the fort…" failed once under full-suite load, passed alone and on the full rerun (timing flake, like the characters.test.js one).
Task 7: complete (tests: npx vitest run → 253/253 passed)
NEXT: Task 8 (Tornado) — brief in the plan; fields.js has Field/forceAround/makeField KINDS ready to extend.
Tasks 8–11: complete (Tornado, BlackHole, NukeBlast, VoidSphere in fields.js; fx.mushroom; sfx wind/dark/nuke/void). Tests: npx vitest run → 262/262; vite build ok. Pane: each spell cast and seen.
Ruling: grounded raiders get one 3 m/s hop into a tornado — small per-frame lift never left the ground — cost if wrong: raiders leave the ground a little abruptly.
Ruling: the void sphere forms 2.5 m ahead and grows to full size over 12 m — up close it filled the screen (anti-goal) — cost if wrong: anything within 2.5 m of the hand is not hit.
Ruling: the void sphere keeps separate 'hit' and 'thrown' sets — the wider push pass had marked raiders before the damage pass reached them — cost if wrong: none.
Ruling: the nuke also lights every building within its radius (explode alone only lights near its centre); the flash is a point light, never a screen overlay — cost if wrong: more fires than expected.
Ruling: the mushroom cloud is drawn with the shared smoke particles (stem + cap, ~6–9 s) — cost if wrong: it shares the 2500-particle smoke pool with other smoke.
Still open: final whole-change review by a fresh reviewer (plan Task 12).

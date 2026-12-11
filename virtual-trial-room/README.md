# Virtual Trial Room · In-silico clinical trial digital twin

> **Concept portfolio · personal project by Vikram Seenivasan.** Project 09 on [vikram-pm.github.io](https://vikram-pm.github.io/).

**Live:** https://vikram-pm.github.io/virtual-trial-room/

[![Virtual Trial Room demo: clinic, inside the body, AFib episode and trial outcome](media/preview.gif)](https://vikram-pm.github.io/p09-virtual-trial-room-demo.mp4)

▶ **[Watch the full 34-second demo](https://vikram-pm.github.io/p09-virtual-trial-room-demo.mp4)**

A live digital twin of a medical-device clinical trial. A virtual participant sits in a 3D clinic wearing the trial device, while a see-through view shows what happens inside the body. Every scenario change reruns the participant's day and a 100-person, 7-day drug-versus-placebo trial in the browser, then says in plain words whether the trial would succeed.

![Clinic view: participant with glucose sensor and insulin pump, live readouts and the day chart](media/clinic.jpg)

## Three trials

| Trial | Device on the participant | Inside the body | Primary endpoint |
|---|---|---|---|
| **T1D-201 · Type 1 diabetes**: adjunct drug with a closed-loop insulin pump | Glucose sensor and patch pump | Glucose and insulin moving through the real aorta, digestion feeding the liver | Time in range (3.9–10.0 mmol/L) |
| **HTN-305 · Hypertension**: once-daily tablet | Blood-pressure watch, reading every 30 minutes | Arteries swelling with each heartbeat, pressure waves, kidneys | Average 24-hour systolic pressure |
| **AF-118 · Atrial fibrillation**: rhythm-control tablet | Chest ECG patch | Upper chambers quivering in AFib, the electrical signal in normal rhythm | Time in atrial fibrillation (AF burden) |

| Inside: diabetes | Inside: hypertension | Inside: AFib |
|---|---|---|
| ![Diabetes](media/inside-diabetes.jpg) | ![Hypertension](media/inside-hypertension.jpg) | ![AFib](media/inside-afib.jpg) |

| Trial outcome | ECG patch close-up |
|---|---|
| ![Trial outcome](media/trial-outcome.jpg) | ![ECG patch](media/devices-ecg.jpg) |

## What it does

- **Live day for one participant.** Pick a child, adult or older adult (adults only for hypertension and AFib), drug or placebo, and a scenario: five presets per trial, sliders for dose, meals, salt, stress, alcohol, sleep and exercise, and live events such as "Snack now", "Stress spike" or "Coffee now". The day plays at 1×, 5× or 20×, and the chart can be scrubbed.
- **Virtual trial in under a second.** 100 participants × 7 days, randomized 1:1, rerun in a Web Worker after every change. The outcome panel gives a verdict ("Likely to succeed", "Positive, but fragile", "Not conclusive yet"), the chance of a clear result, each participant as a dot, the benefit by age group, and safety counts.
- **Real anatomy.** Heart chambers with coronary arteries, great vessels, airways and abdominal organs from BodyParts3D, the liver from the HuBMAP Human Reference Atlas, and lungs built from the reference ribcage and diaphragm. All are fitted to each participant's own skeleton.
- **Realistic people.** MakeHuman characters seated by ray-cast contact with the chair, subdivided, with baked ambient occlusion, skin shading and relaxed eyelids.
- **Calm clinical UI.** An Apple-style layout guided by the NN/g heuristics: visible system status, plain-language statistics, undo for every change, presets over recall, keyboard shortcuts (Space, V, 1–3, ← →, ⌘Z) and a help sheet.

## The product view

| | |
|---|---|
| **User** | Clinical trial designers and medical-device product teams deciding dose, population and sample size before a real trial |
| **Problem** | Trial design decisions are made on spreadsheets and expert guesses, and stakeholders can't see what a protocol means for one patient's day |
| **Bet** | A twin that shows one participant's day and the whole virtual trial side by side makes design trade-offs visible and testable in seconds |
| **North-star metric** | Protocol questions answered before first-patient-in |

## Results (model outputs, default protocols, 100 participants, 7 days)

| Trial | Drug | Placebo | Benefit | Chance of a clear result |
|---|---|---|---|---|
| Type 1 diabetes | 77.7% time in range | 71.0% | +6.7 points (95% CI 2.5 to 10.8) | 88% |
| Hypertension | 140.4 mmHg | 153.0 mmHg | 12.6 mmHg lower | > 99% |
| AFib | 3.4% time in AFib | 10.5% | 7.2 points less | > 99% |

- Shrinking the diabetes trial to 40 participants drops the chance of a clear result to 23%, which is the sample-size trade-off the twin is built to show.
- Doubling the AFib dose to 400 mg lowers AF burden only to 2.6% but brings 34 slow-heart-rate events (none on placebo), a dose versus safety trade-off.

These come from simplified physiology models with synthetic participants. They are not clinical predictions and the app is not a validated simulator.

## How it works

- **Diabetes:** minimal-model glucose–insulin physiology with two-compartment meal absorption, sensor lag and noise, and a closed-loop controller with insulin-on-board limits and a predictive low-glucose suspend.
- **Hypertension:** circadian pressure with a night dip and morning surge, salt sensitivity, work stress and exercise; one-compartment drug kinetics with an Emax effect and steady state from earlier doses.
- **AFib:** onset risk driven by alcohol, sleep, caffeine, exercise and night-time, with episode length shortened and onset reduced by the drug; rate control in AFib and slow heart rate as a dose-related side effect.
- **Trial:** randomized cohort, two-sample test, 95% confidence interval, power from the observed effect size, and subgroup effects by age.
- **3D:** Blender 5.2, MPFB2 humans, OpenUSD variant sets for trial, arm, device and participant, glTF export, and three.js in the browser with ground-truth ambient occlusion.

## Credits

- Organ models: **BodyParts3D**, © The Database Center for Life Science, licensed CC BY 4.0. Liver: **HuBMAP Human Reference Atlas, 3D Reference Organ Set** (Browne et al.), CC BY 4.0. Adapted: simplified, lungs derived from the ribcage and diaphragm, and fitted to each participant.
- Characters: MakeHuman / MPFB2 system assets (CC0). three.js (MIT).

Copyright © 2026 Vikram Seenivasan. See [LICENSE](LICENSE).

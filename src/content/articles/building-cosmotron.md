---
title: "Building COSMOTRON, a rover competition with no rover"
description: "Why we ran a space robotics competition entirely in simulation, and what that taught the team about designing a fair challenge."
category: "Competitions"
date: ""
order: 4
added: "2026-12-24T07:48:07.480Z"
size: "banner"
image: "../../assets/articles/building-cosmotron.png"
imageAlt: Webots simulation of the COSMOTRON rover on a Mars-like surface.
---

Physical rovers are expensive, and that cost keeps a lot of capable students out of space robotics. For COSMOTRON 1.0 at SEDS Ruhuna we asked a simple question: what if the rover only had to exist in software?

## The idea

Participants drive a virtual rover in the Webots simulator to an asteroid impact area and collect samples. It uses the same ideas as a real mission (autonomous navigation, sensing, planning) without any hardware to buy or break.

## What made it hard

A simulated challenge still has to feel like a real one. Most of the technical work was in tuning the mission so it was realistic and demanding, but still fair for teams who had never touched a simulator.

## What I took from it

- Lowering the cost of entry matters more than making the challenge bigger.
- A fair scoring setup is part of the design, not an afterthought.
- Leading the technical side means writing less code and unblocking more people.

The competition won Best Technical Project at the SEDS Sri Lanka APEX Awards 25/26. The next step is connecting the simulation to physical rover builds.

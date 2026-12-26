---
title: "TerraInstinct"
order: 6
tools:
  - JavaScript
  - Canvas
  - PWA
description: >-
  An unlimited geography game I built to practise the places I keep missing.
  Drop a pin and see how close you got.
external_url: "https://p-prakhar.github.io/terra/"
---

I kept finishing [Pinstinct](https://pinstinct.tomjwatson.com/) and wanting
another go, especially at the places I’d missed. That daily game inspired me
to build TerraInstinct for unlimited practice.

[Play a round](/terra/) or [read the source on GitHub](https://github.com/p-prakhar/p-prakhar.github.io/tree/jekyll/terra).

A set has five places. Land within 25 km and you get all 5,000 points.
Miss by more than 250 km and the place goes into your review queue.
As you get closer, the game waits longer before asking again.

The built-in map uses Natural Earth data and works offline once cached.
In Dynamic mode, zoom in to see local streets and buildings where mapped.
OpenFreeMap and AWS receive requests for the area you view. Your guesses
stay on your device unless you share a result.

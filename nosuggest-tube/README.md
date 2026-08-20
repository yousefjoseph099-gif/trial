# FocusTube

A distraction-free, subscriptions-only YouTube client for Android, combining:

- **FreeTube's idea**: your own curated feed, chronological, no algorithm, no recommendations, no Shorts.
- **NoSuggest's playback method**: videos play inside YouTube's *official* embedded player
  (the same one any website uses to embed a YouTube video). This is the key design choice —
  it means this app never has to extract streams, fight SABR, decode botguard challenges,
  or depend on Invidious instances. It asks YouTube for the official embed, the same way
  millions of websites already do, so it isn't caught in the arms race that currently breaks
  FreeTube, NewPipe, and Invidious.

## Trade-off, honestly

Because playback goes through the real YouTube player, ads can appear inside the video player
itself. This app cannot strip them — that's the price of using a playback method that isn't
fighting YouTube's anti-bot systems. If you want an ad-free experience and are willing to
tolerate FreeTube's current instability, that's still the better choice for that specific goal.

## Features

- Add channels by URL, `@handle`, or channel ID.
- Feed pulled from YouTube's own public RSS feeds — no API key, no scraping of the homepage,
  no bot detection.
- Purely chronological feed across all your subscriptions. No ranking, no algorithm.
- PIN lock on Settings, so subscriptions/channel list can't be changed without the code —
  hand the PIN to someone else if you want a genuine external lock.

## Building the APK yourself

This repo is a working [Capacitor](https://capacitorjs.com) Android project. To build locally:

```bash
npm install
npx cap sync android
cd android
./gradlew assembleDebug
```

The resulting APK is at `android/app/build/outputs/apk/debug/app-debug.apk`.

### Or let GitHub build it for you

Push this repo to your own GitHub account. The included workflow
(`.github/workflows/build-apk.yml`) builds a debug APK automatically on every push and
uploads it as a downloadable artifact under the Actions tab — no local Android setup needed.

## What this is not

This is a fresh, minimal project — not a fork of FreeTube's codebase. It reuses FreeTube's
*idea* (subscriptions-only feed) and NoSuggest's *playback approach* (official embed player),
written from scratch to avoid the specific extraction bugs currently affecting FreeTube/NewPipe/
Invidious. It hasn't been used at scale by anyone but you, so treat it as what it is: a small,
new, unreleased project — test it before relying on it.

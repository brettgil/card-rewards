# Card Rewards

A small personal web app that says which credit card to use for a store or category, tracks card perks and credits, and estimates what a new card would add.

- No server, no accounts, no third-party scripts, no dependencies.
- Personal data (which cards you hold, perk ticks, saved stores, spend estimates) stays in the browser's local storage on each device.
- Saved store locations are compared on the device only and never sent anywhere.
- Strict Content Security Policy: only files from this site can load.

## Install on iPhone
Open the site in Safari → Share → **Add to Home Screen**.

## Cards
`js/data.js` is a public catalog of 23 popular US cards (Chase, Amex, Capital One, Citi, Wells Fargo, Discover, BofA, PNC, Robinhood, Apple, Costco). Each entry links the issuer page it was checked against on 2026-12-07; terms that could not be confirmed there are listed under `verify` and shown in the app.

You pick your own cards in the app's Wallet tab, or add a custom card. That list is stored only on your device.

Terms change; edit rates in the Wallet tab or in `js/data.js`.

## Offer extension
A separate Chrome extension in [`extension/`](extension/README.md) adds card offers when you click **Activate all**.

## Offers tab

In the extension, Scan your bank's offers page and click "Copy offers". Paste that text into the app's Offers tab. The app then shows matching offers when you pick a store, and lists offers ending within two weeks. Offers are stored only on that device. A new paste replaces that bank's saved offers.

## Sync (optional)

`sync.html` syncs cards, used perks and offers through one Google Sheet. It asks Google only for `drive.file` access, so it can open only the Sheet it created or one you pick. Sign-in tokens stay in memory. Your Google client ID, API key, project number and Sheet ID are entered on each device (or through a setup link) and are never part of this repo. Only `sync.html` may load Google's scripts.

## Develop
Static files; serve the folder with any static server. Tests: `npm test` (Node 20+, no installs).

## Never commit
Emails, card numbers, account details, Google Sheet IDs, OAuth secrets or personal notes.

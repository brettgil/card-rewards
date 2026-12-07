# Card offers extension (Chrome)

Adds your card-linked offers (Chase Offers, Citi Merchant Offers, PNC, Amex, BofA, Wells Fargo) when **you** click **Activate all**, and keeps a list of offers with expiration dates on this computer.

## How it stays safe
- **No standing access to any website.** It uses Chrome's `activeTab` permission: it can touch only the tab you clicked the extension on, and only when you press a button in its popup.
- **No passwords, no network.** It never sees your login, sends nothing anywhere, and loads no outside code.
- **Clicks only offer buttons.** A button is clicked only if it says Add offer / Add to card / Activate / Enroll, sits inside a tile that mentions cash back or a credit, and the tile has no account wording (balance, card ending, payee, transfer…). Links, form buttons and tiles with two add buttons are skipped.
- **Human pace.** One click every few seconds, at most 150 per run. You see the list of merchants before it starts.
- **Stores only** merchant, offer value and expiration date, in Chrome's local storage on this computer.

Banks don't officially allow automated clicking. Start with **Scan offers** and **Test page**; use **Activate all** at your own discretion.

## Install (Chrome, Edge or Brave)
1. Download this repository (Code → Download ZIP) and unzip it.
2. Open `chrome://extensions`, turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the `extension` folder.
4. Pin the 💳 icon. Open your bank's offers page, click the icon.

Updating: only replace the folder with a version you have reviewed. The extension never updates itself.

## Test page
**Test page** reads the page's structure (button labels, offer names) and clicks nothing. Digits are masked. Read it before sharing it.

`test/mock-offers.html` is a fake offers page used to test the click rules.

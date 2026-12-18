# Free distribution: where the apps are published and what the owner does

The Telegram bot and Mini App need no store. The Android app is free to distribute through the
channels below; none of them costs money. Google Play ($25 once) and the iOS App Store ($99 a year,
needs a Mac and an iOS app) are deliberately not used yet. The `play` flavor stays in the code for
the day that changes.

| Channel | What it is | Who does what |
| --- | --- | --- |
| Direct APK from the Worker | `/download/android`, with self-update | Automatic: the Android release workflow publishes to R2 after the `production` approval |
| GitHub Release | `releases/latest/download/trix.apk`, linked from the landing page | Automatic: the same workflow attaches the APK and its SHA-256 after tagging |
| Landing page | `docs/index.html` (GitHub Pages), a button next to "Open in Telegram" | Done in the repository |
| Telegram Apps Center | Telegram's catalog of Mini Apps | The owner submits it from the bot owner's own Telegram account: check BotFather for the current steps |
| Samsung Galaxy Store, Huawei AppGallery | Free developer accounts, same APK | Optional, the owner registers. A store may forbid an app that updates itself outside the store: then it needs a flavor without self-update, like `play` |

Texts, icon and links for every form live in `store/listing.md`; its lengths are tested. The data-safety
answers are in `mobile/PLAY_CONSOLE.md` and apply to any form that asks what the app collects.

Screenshots are taken by the owner from a phone on a test account (the list is in `store/listing.md`),
after the dark-lime design (ADR-0021) is installed. Fake data would be worse than none.

A new APK reaches testers only after the Android release job is approved in the `production`
environment; a server-only deploy releases no app (it compares `mobile/` with the last `android-vc*` tag).

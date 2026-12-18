# Store listing: Hack Limits

One set of texts for the free channels (the Telegram Apps Center, Samsung Galaxy Store, Huawei
AppGallery). The lengths are kept inside the strictest limits those stores commonly use
(title 30, short description 80, full description 4000 characters), and `test/store-listing.test.ts`
checks them, so the same text can go into any of them. If a form shows a tighter limit, shorten here
first and keep this file the single source.

Icon: `store/icon-512.png` (the launcher icon, 512×512, no transparency).

## English

**Title:** Hack Limits: AI coach

**Short description:** AI coach: your workout plan, progress and food in one place.

**Full description:**

Hack Limits is a training and nutrition coach that fits your week.

- A plan built around your days, equipment and injuries, and rebuilt when life changes.
- One exercise on screen at a time: a set in one tap, a rest timer under your thumb, voice input.
- Progression that follows your results: weights and reps adjust themselves.
- Records, streaks and charts that show what actually changed: weight, strength, muscle load.
- Calories and macros from a photo of your meal, or from a barcode.
- Reminders that come at your time, and an AI coach you can ask anything.
- Trainers can follow clients, log a workout for them and edit the plan by voice.

Free, no ads, no subscription. The same account works in the Telegram bot, the Telegram Mini App and
this app, in English and Ukrainian. Open source.

Health note: Hack Limits is a coaching tool, not medical advice. Stop and see a doctor if something hurts.

## Українська

**Назва:** Hack Limits: AI-тренер

**Короткий опис:** AI-тренер: план тренувань, прогрес і харчування в одному місці.

**Повний опис:**

Hack Limits — тренер із тренувань і харчування, який підлаштовується під твій тиждень.

- План під твої дні, обладнання й травми, який перебудовується, коли життя змінюється.
- Одна вправа на екрані: підхід одним дотиком, таймер відпочинку під пальцем, голосовий ввід.
- Прогресія за результатами: ваги й повтори підлаштовуються самі.
- Рекорди, серії й графіки, що показують реальні зміни: вага, сила, навантаження на м'язи.
- Калорії та БЖВ за фото страви або за штрихкодом.
- Нагадування в потрібний час і AI-тренер, якого можна спитати про що завгодно.
- Тренери ведуть клієнтів, записують тренування за них і правлять план голосом.

Безкоштовно, без реклами й підписки. Один обліковий запис працює в Telegram-боті, міні-застосунку
Telegram і в цьому застосунку, українською та англійською. Відкритий код.

Зауваження про здоров'я: Hack Limits — інструмент для тренувань, а не медична порада. Якщо щось болить, зупинись і зверніся до лікаря.

## Screenshots to take

Real screenshots from a phone, dark theme, 9:16 (for example 1080×1920), no personal data on screen
(use a test account). Five, in this order:

1. Today: the day's plan and streak.
2. Focus mode: one exercise, the set fields and the rest timer.
3. Progress: a line chart with its axis and the muscle trend.
4. Food: calories and macros from a meal photo.
5. Trainer view: a client card with the logged workout.

## Links for the forms

- Privacy policy: `https://<worker>/privacy.html`
- Account deletion: `https://<worker>/account-deletion.html`
- Bot: `https://t.me/hack_limits_bot`
- Direct APK: `https://github.com/sanych44474/trix/releases/latest/download/trix.apk`
- Source: `https://github.com/sanych44474/trix`

Replace `<worker>` with the production Worker origin, as in `mobile/PLAY_CONSOLE.md`. The data-safety
answers in that file apply to every store form that asks what the app collects.

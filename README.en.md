<p align="center">
  <img src="assets/cover.jpg" alt="✦ Story Book ✦ — SillyTavern → Notion" width="62%">
</p>

<p align="center">
  <a href="https://github.com/satsvi97/story-book/releases"><img alt="release" src="https://img.shields.io/github/v/release/satsvi97/story-book?color=c9a86a&label=release"></a>
  <img alt="SillyTavern" src="https://img.shields.io/badge/SillyTavern-1.12%2B-8a6fb0">
  <img alt="Notion" src="https://img.shields.io/badge/Notion-API-c9a86a">
  <img alt="tests" src="https://img.shields.io/badge/tests-82%20green-6f9e6f">
  <img alt="made with love" src="https://img.shields.io/badge/made%20with-%E2%9D%A4%20Selena-c9a86a">
</p>

<p align="center">
  <b>A SillyTavern extension that turns your roleplay chat into chapters of a book in Notion.</b><br>
  First the honest log, then literary prose from the model of your choice.
</p>

<p align="center">
  <a href="README.md">Русский</a> · <b>English</b>
</p>

---

## ✦ What it is

You play. Messages pile up. A week later it is no longer a chat but a story you want to reread — and hate to lose.

**Story Book** slices the chat into chapters and puts them into a Notion database. A second step sends each chapter to a model, which rewrites the log as prose: third person, past tense, long paragraphs, no `Kian:` at the start of every line. The original log stays inside the page, under a toggle — forever.

| | |
|---|---|
| ✂️ **Slicing** | chat → chapters of N messages, no duplicates, resumes where it stopped |
| 📖 **Literary pass** | chapter → prose from the model you pick, with a title |
| 🖼 **Illustrations** | images generated in the chat move into the chapter |
| 🎨 **Cover** | one image for every chapter of a story; cropped to the 5:2 Notion header on upload |
| 🏷 **Fandom** | every book has its own fandom: pick from the list or type a new one |
| ⏱ **Auto mode** | slice new chapters by itself while you play |
| 🗂 **Per-story views** | every book gets its own tab in the database |
| 🧪 **82 checks** | slicing, answer parsing, Notion errors — offline |

## ✦ What's new in 0.2.0

- 🏷 **Book fandom** — a select in the panel, a `＋` button for a new one, and a prompt on the first slice; the Notion database gets its own «Фандом» property.
- ✂️ **Cover cropping** — picking an image opens a crop dialog: 5:2 (1500×600) for the Notion header, 16:9 or free crop, or «Save as is».
- 🎚 **Overlay opacity** — a slider for the dimming under the modal dialogs (55% by default).

## ✦ Install

In SillyTavern: **Extensions → Install extension** → paste

```
https://github.com/satsvi97/story-book
```

Then **Extensions → 🔄 Update** next to `✦ STORY BOOK ✦` when a new version ships, followed by F5 with cache reset.

Manual: copy the folder into `public/scripts/extensions/third-party/story-book` and reload the page. A manual copy has no Update button.

## ✦ First run in five minutes

### 1. Notion integration

Open https://www.notion.so/my-integrations → **New integration** → name and workspace → **Save**. Copy the **Internal Integration Secret** — it starts with `ntn_` (older ones with `secret_`).

### 2. Give the integration access

Notion shows an integration nothing you did not open for it by hand. Two things must be shared:

- the **parent page** — if you are going to create a database with the `+` button;
- the **book database itself** — if you pick an existing one.

In Notion open the page or database → `•••` in the top right → **Connections** → find your integration → **Confirm**.

### 3. The panel

Settings → **Extensions** → open `✦ STORY BOOK ✦`.

| Field | What to put there |
|---|---|
| **Notion token** | the `ntn_…` secret. Stored in SillyTavern settings, never sent anywhere else |
| **Notion page for the book database** | only for the `+` button. A full link works — the id is extracted |
| **Book database** | pick one from the list, press `⟳` to refresh, or create with `+` |
| **Connection profile** | which model writes the prose. Empty = SillyTavern's current connection |
| **Messages per chapter** | 5 by default. For long prose keep it 3–5 |
| **Character and chat** | which story we are working on |
| **Chapter style** | instructions for the model: language, person, tense, length |
| **Book cover** | one image for every chapter of this story |
| **Auto slicing** | slice new chapters by itself while you play |
| **and write prose right away** | send new chapters to the model without pressing the second button |

After pasting the token press `⟳` — the log should say `Баз видно: N` (databases visible: N).

### 4. Slicing

Pick a character and a chat → **Нарезать главы** (slice chapters). The log:

```
[21:47:18] Нарезка глав: +3 глав, картинок 2, пропущено 0
```

Pressing again never duplicates: the slicing cursor lives inside the database, in a `Sync` property. Wrote more messages — press again, only the new chapters are added.

### 5. Literary pass

Open that chat in SillyTavern (really open it, not just select it in the panel — the model needs the character and world info) → **Литерализовать**.

```
[21:52:06] Глава 2 из 3: жду модель
[21:53:40] глава 2: переписана (2 из 3)
```

If the model keeps playing the scene instead of writing prose, or the answer is cut off, the chapter is **not saved** and stays raw — the log tells you why. That is a guard, not a breakage.

### 6. Illustrations

Images SillyTavern generated for the messages move into the chapter during slicing — below the text, under an “Иллюстрации” heading.

If chapters were sliced earlier and have no images, press **Оформить существующие** (dress existing chapters): the extension rereads the chat, finds images by each chapter's message range and adds the missing ones. Already inserted images are never duplicated.

## ✦ What it looks like in Notion

<p align="center">
  <img src="assets/screenshot-notion.jpg" alt="A book gallery in Notion: every chapter has its own cover and finished text" width="92%">
</p>

<p align="center"><i>The book gallery: each chapter is a card with a cover and finished prose. The images at the sides came from the chat.</i></p>

One database, one page per chapter:

| Title | Book | Chapter | Status |
|---|---|---|---|
| \| 07 \| Пепел на ладони | Аркус.png / Аркус - 2025-6-1@22h47m10s | 7 | литерализована |

A book = character + chat file. A new story with the same character = a new chat = a new book. On the first chapter of a book the extension creates a separate tab in the database with the chat name.

A chapter page: divider → prose → “Иллюстрации” → “Оригинал переписки” (toggle with the log) → “Служебные данные” (slicing cursor, hands off).

## ✦ If something goes wrong

| In the log | What to do |
|---|---|
| `Notion не принял токен` | the secret is incomplete or belongs to another integration. Copy `ntn_…` again and press `⟳` |
| `Интеграция не видит эту страницу или базу` | step 2 is missing: `•••` → **Connections** → connect the integration |
| `У интеграции нет прав на эту базу` | same, but for the selected database |
| `выбери базу книги` | press `⟳` and pick one, or create with `+` |
| `Выбери персонажа и чат` | the selects at the top of the panel are empty |
| `в Таверне открыт чат «X», а в панели выбран «Y»` | the panel did not follow the open chat — switch chats or reload |
| `нечего нарезать` | the chat has fewer messages than one chapter needs |
| `всё нарезано, остался хвост N сообщ.` | normal: not enough messages for a new chapter yet |
| `ответ модели оборван по лимиту` | lower “Messages per chapter” or raise the limit in the profile |
| `ответ модели не похож на главу` | the model continued the scene instead of writing prose — change the profile or sharpen the style |

## ✦ Limitations

- The literary pass works only for the **open** chat: the model sees the current character and world info.
- **Group chats** are not supported.
- A run cannot be cancelled halfway — wait for the end or reload the page.
- One style for all books. Different tones per story are not supported yet.
- If rewriting a single chapter fails, it cannot be fixed in place — only “rewrite everything” for the whole book.
- Images that are external links on other domains may fail to download (CORS). Local `/user/images` files always work.
- Auto slicing in a background tab may fire with up to a minute delay: browsers throttle timers.
- **The interface and logs are in Russian for now.** This README is the English companion.

## ✦ How it is built

| File | What is inside |
|---|---|
| `index.js` | UI, Notion transport, chat reading, model call |
| `book.js` | pure functions: slicing, prompt, answer parsing |
| `store.js` | Notion database adapter: schema, chapters, views |
| `ui.js` | panel bindings |
| `test.mjs` | offline tests: `node test.mjs` |

Tests run without a browser or a token: `node test.mjs` → `all ok`.

## ✦ Author

**Selena** ([satsvi97](https://github.com/satsvi97)) — made with love, for herself and for anyone who plays long.

License: [CC BY-NC-ND 4.0](LICENSE) — free to use and share only unmodified with attribution (© Selena's Tavern); selling, modifying or publishing derivatives is not allowed.

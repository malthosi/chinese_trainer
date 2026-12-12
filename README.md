# HSK Trainer

Spaced-repetition flashcards for HSK 1–6 vocabulary (4,991 words), for iPhone and any modern browser.

**Open the app:** https://malthosi.github.io/chinese_trainer/

On iPhone: open the link in Safari → Share → **Add to Home Screen**. Open it once while online; after that it works offline.

## Features
- Choose which HSK levels (1–6) to study
- Both directions: 汉字 → English and English → 汉字, each its own card with its own schedule
- SM-2 spaced repetition (as in Anki) with Again / Hard / Good / Easy and learning steps
- Example sentences with pinyin and translation, tone colours, read-aloud with the device's Chinese voice
- Word browser with search by characters, toneless pinyin or English
- Backup to and restore from a file or copied text

## Privacy and safety
Everything runs in your browser. The app makes no requests to other sites, has no analytics, and its
Content-Security-Policy only allows its own files. Progress is stored only on your device (localStorage).

## Files
| File | Purpose |
| --- | --- |
| `index.html` | The app page, including the word and sentence data |
| `app.js` | App code |
| `sw.js` | Offline cache |
| `manifest.webmanifest`, `icon-*.png` | Home screen install |
| `tools/` | Source and scripts that build the files above |

## Rebuilding
```
cd tools && npm install
# put hsk.json (drkameleon/complete-hsk-vocabulary complete.min.json) and the
# tatoeba-sentence-pairs-in-mandarin-chinese-english package in tools/dl/
node build.js dl        # writes tools/data.json
node icons.js           # optional, needs Playwright
python3 make_standalone.py
```
`make_standalone.py` gives `sw.js` a new cache name whenever the app changes,
so installed copies update on their next launch while online.

## Data sources and licences
- Word list, pinyin and definitions: [complete-hsk-vocabulary](https://github.com/drkameleon/complete-hsk-vocabulary), based on CC-CEDICT (CC BY-SA 4.0)
- Example sentences: [Tatoeba](https://tatoeba.org) (CC BY 2.0 FR); sentence pinyin generated with pinyin-pro

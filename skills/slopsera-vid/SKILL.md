---
name: slopsera-vid
description: Make a video for one published Slopsera lesson on the creator's Apple Silicon Mac, narrated only from what passed the slop check. Use when a creator asks for a lesson video, or to re-voice or re-render one.
---

# Slopsera lesson video

The video says and shows only what passed the slop check. The scripts choose the content and the timing. Your work is to run them, help the creator with the spoken words, and report what was left out.

`SKILL` below is the folder that holds this file. Installed from a Slopsera site it is `$HOME/.slopsera/slopsera-vid`. `DIR` is one folder per video, outside any git repository, for example `~/slopsera-videos/<course>-<lesson>`. `<course>` and `<lesson>` are the slugs in the lesson's address, `/courses/<course>/<lesson>/`.

## 1. Check the machine

```sh
node SKILL/scripts/doctor.mjs
```

Give the creator the fix printed under each `MISSING` line, and ask before you install anything. Done when every line says `ok`. The `say` line may stay `MISSING` if the creator records their own voice.

## 2. Write the narration script

```sh
node SKILL/scripts/narration.mjs <course> <lesson> DIR
```

This reads the published lesson from the Slopsera site named in `SKILL/site.txt` (the default site when that file is missing; `--site <url>` overrides it) and writes `DIR/narration.json`, with a copy of the lesson in `DIR/lesson.json`. Tell the creator every "left out" line it prints, with the reason, so they know what the video does not cover.

Each line in the file has:

- `id`, used to name recordings.
- `sentence` or `equation`: what appears on screen. Leave these as they are. Step 3 refuses a changed one, and a changed `title`.
- `say`: what is spoken and shown as the subtitle. This is the only field to edit.

In `say`:

- Where `$…$` remains, replace it with the words that read that formula aloud.
- An equation says "Look at this equation." by default. You may propose how to read it. `"say": ""` shows it in silence for 3 seconds.

Show the creator all the `say` text and let them change it. Words that differ from the generated ones are not slop checked, and you add no claim of your own. Done when the creator approves the script.

## 3. Make the audio

Ask the creator which voice to use.

- **Their own** (preferred): one recording for each line with words, named by its id (`s01.m4a`, `e03.wav`), all in one folder.

  ```sh
  node SKILL/scripts/voice.mjs DIR --takes <folder>
  ```

- **A speech API**, when the creator has a key. They put it in `SKILL/.env` themselves; do not ask for it in the chat and do not print that file.

  ```sh
  node SKILL/scripts/voice.mjs DIR --tts [--voice <name>]
  ```

  `TTS_API_KEY` is the only line needed for Google Gemini (`GEMINI_API_KEY` also works). For a service with OpenAI's `/audio/speech` route, add `TTS_PROVIDER=openai`, and `TTS_BASE_URL`, `TTS_MODEL`, and `TTS_VOICE` when they differ from OpenAI's. Tell the creator that the `say` text goes to that service. Each line is kept in `DIR/tts/`, so an edited script sends only the changed lines.

- **macOS text-to-speech**: tell them that Slopsera has not checked Apple's terms for publishing a system voice.

  ```sh
  node SKILL/scripts/voice.mjs DIR [--voice Samantha]
  ```

This writes `DIR/narration.wav` and `DIR/storyboard.json`, and lists the lines that carry the creator's own words.

## 4. Check and render

```sh
node SKILL/scripts/validate.mjs DIR/storyboard.json
node SKILL/scripts/render.mjs DIR/storyboard.json DIR/<lesson>.mp4
```

Render after the validator prints `PASS`. An error names the line that cannot be drawn in full. Shorten its `say`, or delete the line from `narration.json` and tell the creator, then repeat step 3.

## 5. Hand over

Ask the creator to watch `DIR/<lesson>.mp4` from start to end. After they accept it:

1. They upload it to their own YouTube channel.
2. They open `<site>/create/<course>/<lesson>/`, paste the link under **Video**, and choose **Save video**.
3. They publish the course again from `<site>/create/<course>/`.

`<site>` is the address in `SKILL/site.txt`, or `https://slopcera.nskrvyt.workers.dev` without that file.

Only the course's creator can add the link. Learners see that the video is not slop checked.

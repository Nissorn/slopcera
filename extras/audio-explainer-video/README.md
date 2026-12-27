# Video from audio

This skill turns a Thai learning recording into a 1080p animated explainer video. It transcribes Thai only. You give it the audio, such as a NotebookLM audio overview. Your agent writes the storyboard. The scripts transcribe, check the layout, and render on your Mac.

It was built first as a separate tool, VideoLearn, during ForgeHacks. Its visuals are not slop checked.

## Set up

You need an Apple Silicon Mac, Node 22 or newer, `ffmpeg`, and [`uv`](https://docs.astral.sh/uv/).

```sh
mkdir -p my-videos/.agents/skills && cp -R extras/audio-explainer-video my-videos/.agents/skills/
cd my-videos/.agents/skills/audio-explainer-video
npm install && npx playwright-core install chromium-headless-shell
uvx --from huggingface_hub hf download deepdml/faster-whisper-large-v3-turbo-ct2   # the model, once
```

## Use

Open your agent in `my-videos/`, put the audio in `_source/`, and ask:

```text
Make a study video from _source/lesson1.m4a with the audio-explainer-video skill.
```

To change a video, name the scene and the change. Only the changed parts of the video render again. [SKILL.md](SKILL.md) has the full workflow.

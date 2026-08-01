# Rapid Fire: Multimodal

> Question → 3-line answer, flashcard style.

!!! info "Prerequisites"

    [Multimodal](../09-multimodal/index.md) — work through the full section first. This deck strengthens recall
    of material you already understand; it will quietly fail you on material you don't.

## How to use this deck

Cover the answer. Read only the question. **Say your answer out loud, in full sentences**, as if
explaining it to someone who hasn't read the page. Then uncover and compare — not "did I know
it?" but *did I say it as cleanly as that?*

Recognising an answer feels almost identical to being able to produce one, and the two come apart
the moment you have to actually explain something. Anything you couldn't say fluently is a signal
to reread its full page, one click away below.

## Vision

**How does a VLM "see" an image?**
A vision encoder (ViT-style) splits the image into patches, embeds them, and a projection layer maps those embeddings into the LLM's token space — the image becomes a sequence of tokens interleaved with text, attended over like any other context.

**How much does an image cost in tokens?**
It scales with resolution: Claude charges roughly (width × height)/750 tokens, capped around ~1,600 per image at standard resolution (high-res mode on 2026 models runs to ~4,800); OpenAI-style tiling charges a base ~85 tokens plus ~170 per 512px tile. Resize client-side — a 4K screenshot at native size is mostly wasted spend.

**What does the "detail" setting change?**
Low detail sends a fixed small thumbnail for a flat, tiny token cost — enough for "what is this a picture of." High detail tiles the full-resolution image — needed for reading text, dense UI, or charts. It's the cost/fidelity knob for vision-heavy pipelines.

**OCR vs vision parsing for PDFs — how do you choose?**
Text-layer extraction (pdfplumber-class) is near-free and exact but loses layout and fails on scans, charts, and complex tables. VLM parsing reads all of that but costs tokens per page and can misread. Production hybrid: extract text cheaply, route only pages with figures/tables/scans through the VLM.

**What is the chart-misreading failure mode?**
VLMs interpolate plausible values from axes and visual position — on dense, low-contrast, or unlabeled charts they return confidently wrong numbers, and the output gives no signal it guessed. Mitigate: fetch the underlying data when possible, ask the model to distinguish read vs estimated values, and cross-check any number that drives a decision.

**What is CLIP and why does it matter for search?**
A model trained contrastively on image-text pairs so images and texts land in one shared embedding space — text can retrieve images (and vice versa) by cosine similarity, and zero-shot classification is just "which label text is nearest." It's the foundation of multimodal embeddings and image RAG.

**How do you build RAG over documents with images?**
Two routes: embed images directly with a CLIP-family multimodal embedder and retrieve them alongside text, or caption/describe each image with a VLM at ingestion and index the text. Captioning is simpler and searches better for detail; direct embedding preserves visual similarity.

## Audio and voice

**What is Whisper, and where does it fit?**
OpenAI's open-weights encoder-decoder speech-to-text transformer, trained on ~680K hours of weakly supervised multilingual audio — robust to accents and noise, with transcription plus translation. large-v3 is the reference open model; hosted STT of this class runs around $0.006/min. Known quirk: it hallucinates text on silence or music.

**How does a voice agent pipeline (STT→LLM→TTS) work?**
Three stages: transcribe speech, run the LLM on text, synthesize the reply. Each stage is independently swappable, observable, and guardable — but latencies stack, and naive implementations land at 1s+ per turn against the ~200–300ms gap humans expect in conversation.

**How do you cut voice-pipeline latency?**
Stream every stage: streaming STT with partial transcripts and endpointing (detecting the user finished), begin LLM inference immediately, and start TTS on the first sentence rather than the full reply. Well-engineered pipelines reach ~500–800ms voice-to-voice; add barge-in (user interrupts playback) for naturalness.

**What is speech-to-speech, and how does it compare to the pipeline?**
A single natively-audio model consumes and produces speech directly (GPT-4o-Realtime class): ~300ms responses and it hears/renders tone, emotion, and prosody that text pipelines destroy. Costs: audio tokens are pricier, and you lose the clean text seams where pipelines insert guardrails, logging, and stage swaps.

**Pipeline or speech-to-speech — decision rule?**
Pipeline when you need control: auditable transcripts, mid-pipeline moderation, RAG/tool orchestration in text, per-stage vendor choice. Speech-to-speech when conversational latency and naturalness are the product. Common hybrid: speech-to-speech front end that hands off to text tools for the actual work.

**What else besides transcription does production STT need?**
Speaker diarization (who spoke when), word-level timestamps, custom-vocabulary boosting for product names, endpointing for turn-taking, and streaming partials — reasons real-time products often use Deepgram/AssemblyAI-class streaming APIs over batch Whisper.

**What are audio tokens?**
Native-audio models tokenize sound itself (via learned acoustic codecs) — roughly 10× more tokens per second of audio than the equivalent text, priced accordingly. It's why realtime voice costs more per minute than a text conversation of the same content.

_Full treatment: **[Multimodal](../09-multimodal/index.md)** — the mechanisms behind every answer above._

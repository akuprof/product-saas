// Trichy Insight AI Engine: media engine
//
// Stage 2 of the pipeline. Reads a job's `story_payload` (slides +
// narration script from the content engine) and produces the raw media:
// one background image per slide, a Tamil narration MP3, and a time-coded
// `.srt` built from ElevenLabs' character-level alignment. Results are
// uploaded to the `media` storage bucket and recorded in `media_assets`.

import { createClient } from "npm:@supabase/supabase-js@2";
import { captureException } from "../_shared/sentry.ts";

const MEDIA_BUCKET = "media";
const SENTENCE_BOUNDARY = /(?<=[.!?॥])\s+/;

interface Slide {
  slide_number: number;
  tamil_text: string;
  image_prompt: string;
}

interface StoryPayload {
  slides: Slide[];
  narration_script: string;
  hashtags: string[];
}

interface MediaEngineRequest {
  job_id: string;
}

async function generateSlideImage(prompt: string): Promise<Uint8Array> {
  const response = await fetch("https://api.openai.com/v1/images/generations", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${Deno.env.get("OPENAI_API_KEY")}`,
    },
    body: JSON.stringify({
      model: "dall-e-3",
      prompt,
      size: "1024x1792",
      response_format: "b64_json",
      n: 1,
    }),
  });

  if (!response.ok) {
    throw new Error(
      `Image generation failed: ${response.status} ${await response.text()}`,
    );
  }

  const { data } = await response.json();
  return Uint8Array.from(atob(data[0].b64_json), (c) => c.charCodeAt(0));
}

interface TtsAlignment {
  audio: Uint8Array;
  characters: string[];
  startTimes: number[];
  endTimes: number[];
}

async function generateNarration(script: string): Promise<TtsAlignment> {
  const voiceId = Deno.env.get("ELEVENLABS_VOICE_ID");
  const response = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}/with-timestamps`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "xi-api-key": Deno.env.get("ELEVENLABS_API_KEY")!,
      },
      body: JSON.stringify({
        text: script,
        model_id: "eleven_multilingual_v2",
      }),
    },
  );

  if (!response.ok) {
    throw new Error(
      `TTS request failed: ${response.status} ${await response.text()}`,
    );
  }

  const result = await response.json();
  return {
    audio: Uint8Array.from(atob(result.audio_base64), (c) => c.charCodeAt(0)),
    characters: result.alignment.characters,
    startTimes: result.alignment.character_start_times_seconds,
    endTimes: result.alignment.character_end_times_seconds,
  };
}

function formatSrtTimestamp(seconds: number): string {
  const ms = Math.round(seconds * 1000);
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  const millis = ms % 1000;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${
    String(s).padStart(2, "0")
  },${String(millis).padStart(3, "0")}`;
}

// Splits the narration into sentence-level cues and looks up each cue's
// start/end time from ElevenLabs' per-character alignment.
function buildSrt(script: string, alignment: TtsAlignment): string {
  const sentences = script.split(SENTENCE_BOUNDARY).filter((s) =>
    s.trim().length > 0
  );

  let cursor = 0;
  const cues: string[] = [];

  sentences.forEach((sentence, index) => {
    const startChar = script.indexOf(sentence, cursor);
    const endChar = startChar + sentence.length - 1;
    cursor = endChar + 1;

    const startTime = alignment.startTimes[startChar] ??
      alignment.startTimes.at(-1) ?? 0;
    const endTime = alignment.endTimes[endChar] ?? alignment.endTimes.at(-1) ??
      startTime;

    cues.push(
      `${index + 1}\n${formatSrtTimestamp(startTime)} --> ${
        formatSrtTimestamp(endTime)
      }\n${sentence.trim()}\n`,
    );
  });

  return cues.join("\n");
}

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  const { job_id }: MediaEngineRequest = await req.json();
  if (!job_id) {
    return new Response(JSON.stringify({ error: "Missing job_id" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const supabase = createClient(supabaseUrl, supabaseKey);

  const { data: job, error: jobError } = await supabase
    .from("content_jobs")
    .select("id, story_payload, source_media_urls")
    .eq("id", job_id)
    .single();

  if (jobError || !job?.story_payload) {
    return new Response(
      JSON.stringify({
        error: jobError?.message ?? "Job has no story_payload",
      }),
      { status: 404, headers: { "Content-Type": "application/json" } },
    );
  }

  const story = job.story_payload as StoryPayload;
  const sourceMediaUrls = (job.source_media_urls as string[] | null) ?? [];

  try {
    const carouselUrls: string[] = [];
    for (const slide of story.slides) {
      // A submitted reference image for this slide skips AI generation entirely.
      const providedUrl = sourceMediaUrls[slide.slide_number - 1];
      if (providedUrl) {
        carouselUrls.push(providedUrl);
        continue;
      }

      const imageBytes = await generateSlideImage(slide.image_prompt);
      const path = `${job_id}/slide-${slide.slide_number}.png`;

      const { error: uploadError } = await supabase.storage
        .from(MEDIA_BUCKET)
        .upload(path, imageBytes, { contentType: "image/png", upsert: true });
      if (uploadError) throw uploadError;

      const { data: publicUrl } = supabase.storage.from(MEDIA_BUCKET)
        .getPublicUrl(path);
      carouselUrls.push(publicUrl.publicUrl);
    }

    const narration = await generateNarration(story.narration_script);
    const audioPath = `${job_id}/narration.mp3`;

    const { error: audioUploadError } = await supabase.storage
      .from(MEDIA_BUCKET)
      .upload(audioPath, narration.audio, {
        contentType: "audio/mpeg",
        upsert: true,
      });
    if (audioUploadError) throw audioUploadError;

    const { data: audioPublicUrl } = supabase.storage.from(MEDIA_BUCKET)
      .getPublicUrl(audioPath);
    const subtitleSrt = buildSrt(story.narration_script, narration);

    const { data: mediaAsset, error: insertError } = await supabase
      .from("media_assets")
      .insert({
        job_id,
        carousel_urls: carouselUrls,
        audio_url: audioPublicUrl.publicUrl,
        subtitle_srt: subtitleSrt,
      })
      .select()
      .single();
    if (insertError) throw insertError;

    // Hand off to the rendering engine (stage 3) without blocking the response.
    const handoff = fetch(`${supabaseUrl}/functions/v1/rendering-engine`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${supabaseKey}`,
      },
      body: JSON.stringify({ job_id }),
    }).catch((err) => console.error("rendering-engine handoff failed:", err));

    // deno-lint-ignore no-explicit-any
    (globalThis as any).EdgeRuntime?.waitUntil(handoff);

    return new Response(JSON.stringify({ media_asset: mediaAsset }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    await captureException(err, { function: "media-engine", job_id });
    await supabase.from("content_jobs").update({ status: "failed" }).eq(
      "id",
      job_id,
    );

    return new Response(
      JSON.stringify({
        error: err instanceof Error ? err.message : String(err),
      }),
      { status: 500, headers: { "Content-Type": "application/json" } },
    );
  }
});

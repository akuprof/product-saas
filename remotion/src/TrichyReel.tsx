import React from "react";
import {
  AbsoluteFill,
  Audio,
  Img,
  Sequence,
  interpolate,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { activeCue, parseSrt } from "./srt";

export interface Slide {
  slide_number: number;
  tamil_text: string;
  image_url: string;
}

export interface TrichyReelProps {
  slides: Slide[];
  audioUrl: string;
  subtitleSrt: string;
}

// Keeps text clear of the Instagram/Shorts UI chrome (top status bar,
// bottom caption/action rail) — checked again in the QC gateway.
const SAFE_AREA_TOP = 220;
const SAFE_AREA_BOTTOM = 320;

function KenBurnsSlide({ slide, durationInFrames }: { slide: Slide; durationInFrames: number }) {
  const frame = useCurrentFrame();
  const zoom = interpolate(frame, [0, durationInFrames], [1, 1.12], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const panX = interpolate(frame, [0, durationInFrames], [0, slide.slide_number % 2 === 0 ? -30 : 30], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  return (
    <AbsoluteFill style={{ overflow: "hidden" }}>
      <Img
        src={slide.image_url}
        style={{
          width: "100%",
          height: "100%",
          objectFit: "cover",
          transform: `scale(${zoom}) translateX(${panX}px)`,
        }}
      />
      <AbsoluteFill
        style={{
          justifyContent: "flex-end",
          alignItems: "center",
          paddingBottom: SAFE_AREA_BOTTOM + 80,
          paddingTop: SAFE_AREA_TOP,
          paddingLeft: 64,
          paddingRight: 64,
          background: "linear-gradient(to top, rgba(0,0,0,0.65), rgba(0,0,0,0) 40%)",
        }}
      >
        <p
          style={{
            fontFamily: "'Noto Sans Tamil', sans-serif",
            fontSize: 56,
            fontWeight: 700,
            color: "white",
            textAlign: "center",
            lineHeight: 1.3,
            textShadow: "0 2px 12px rgba(0,0,0,0.6)",
          }}
        >
          {slide.tamil_text}
        </p>
      </AbsoluteFill>
    </AbsoluteFill>
  );
}

function Subtitles({ subtitleSrt }: { subtitleSrt: string }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const cues = parseSrt(subtitleSrt);
  const cue = activeCue(cues, frame / fps);

  if (!cue) return null;

  return (
    <AbsoluteFill
      style={{
        justifyContent: "flex-end",
        alignItems: "center",
        paddingBottom: SAFE_AREA_BOTTOM,
        paddingLeft: 80,
        paddingRight: 80,
      }}
    >
      <p
        style={{
          fontFamily: "'Noto Sans Tamil', sans-serif",
          fontSize: 40,
          color: "white",
          background: "rgba(0,0,0,0.55)",
          padding: "12px 24px",
          borderRadius: 12,
          textAlign: "center",
        }}
      >
        {cue.text}
      </p>
    </AbsoluteFill>
  );
}

export function TrichyReel({ slides, audioUrl, subtitleSrt }: TrichyReelProps) {
  const { durationInFrames } = useVideoConfig();
  const perSlideDuration = Math.floor(durationInFrames / slides.length);

  return (
    <AbsoluteFill style={{ backgroundColor: "black" }}>
      <Audio src={audioUrl} />
      {slides.map((slide, index) => (
        <Sequence
          key={slide.slide_number}
          from={index * perSlideDuration}
          durationInFrames={
            index === slides.length - 1
              ? durationInFrames - index * perSlideDuration
              : perSlideDuration
          }
        >
          <KenBurnsSlide slide={slide} durationInFrames={perSlideDuration} />
        </Sequence>
      ))}
      <Subtitles subtitleSrt={subtitleSrt} />
    </AbsoluteFill>
  );
}

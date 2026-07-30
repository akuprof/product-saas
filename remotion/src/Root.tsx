import React from "react";
import { Composition } from "remotion";
import { getAudioDurationInSeconds } from "@remotion/media-utils";
import { TrichyReel } from "./TrichyReel";
import { trichyReelSchema, TrichyReelProps } from "./schema";

const FPS = 30;

const defaultProps: TrichyReelProps = {
  slides: [
    {
      slide_number: 1,
      tamil_text: "திருச்சி இன்சைட் - சான்று ஸ்லைடு",
      image_url: "https://placehold.co/1080x1920",
    },
  ],
  audioUrl: "",
  subtitleSrt: "",
};

export function Root() {
  return (
    <Composition
      id="TrichyInsightReel"
      component={TrichyReel}
      schema={trichyReelSchema}
      fps={FPS}
      width={1080}
      height={1920}
      durationInFrames={FPS * 10}
      defaultProps={defaultProps}
      calculateMetadata={async ({ props }) => {
        if (!props.audioUrl) {
          return { durationInFrames: FPS * 10 };
        }
        const durationSeconds = await getAudioDurationInSeconds(props.audioUrl);
        return { durationInFrames: Math.ceil(durationSeconds * FPS) };
      }}
    />
  );
}

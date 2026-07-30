import { z } from "zod";

export const slideSchema = z.object({
  slide_number: z.number(),
  tamil_text: z.string(),
  image_url: z.string(),
});

export const trichyReelSchema = z.object({
  slides: z.array(slideSchema),
  audioUrl: z.string(),
  subtitleSrt: z.string(),
});

export type Slide = z.infer<typeof slideSchema>;
export type TrichyReelProps = z.infer<typeof trichyReelSchema>;

import { z } from "zod";

export const consentSchema = z.object({
  accepted: z.literal(true),
  consentVersion: z.string().min(1).max(40),
});

export const chatRequestSchema = z.object({
  conversationId: z.string().regex(/^[a-fA-F0-9]{24}$/).optional(),
  question: z.string().trim().min(2).max(4000),
}).strict();

export const conversationUpdateSchema = z.object({
  title: z.string().trim().min(1).max(120),
}).strict();

export const feedbackSchema = z.object({
  feedback: z.enum(["helpful", "not_helpful"]),
}).strict();

export const assistantResponseSchema = z.object({
  answer: z.string().trim().min(1).max(8000),
  keyPoints: z.array(z.string().trim().min(1).max(500)).max(8).default([]),
  recommendations: z.array(z.string().trim().min(1).max(600)).max(8).default([]),
  limitations: z.array(z.string().trim().min(1).max(500)).max(6).default([]),
}).strict();

export type AssistantResponse = z.infer<typeof assistantResponseSchema>;

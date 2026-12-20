import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";

const digest = (text: string) => createHash("sha256").update(text).digest();

/** Compares secrets without revealing, through timing, how much of a guess was right. */
export const safeEqual = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

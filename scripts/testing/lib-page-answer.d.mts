/**
 * Types for lib-page-answer.mjs, so its test can use it. The .mjs file stays the implementation;
 * this only describes its shape.
 */

export type PageAnswer = {
  openedPath: string;
  finalPath: string;
  status: number;
  showsErrorOrNotFoundPage: boolean;
  errorOnPurpose?: { status: number };
  redirectOnPurpose?: { to: string };
};

export declare const faultOfPageAnswer: (answer: PageAnswer) => string | null;

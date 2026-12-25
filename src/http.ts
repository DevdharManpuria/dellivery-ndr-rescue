import type { NextFunction, Request, Response } from "express";
import { logError } from "./pii.ts";

// Small helpers for the routes that other people call.
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export const isUuid = (value: unknown): value is string => typeof value === "string" && UUID.test(value);
export const isText = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";
export const fail = (res: Response, status: number, error: string) => void res.status(status).json({ error });

// Express recognises an error handler by its four parameters.
export function onError(error: Error & { status?: number }, _req: Request, res: Response, _next: NextFunction): void {
  if (error.status === 400 || error.status === 413) return fail(res, error.status, "We cannot read this request");
  logError("Request failed", error);
  fail(res, 500, "Something went wrong on our side");
}

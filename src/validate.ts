import { InputError } from "./errors.js";
import { isIsoDate, parseOffset, parseTimestamp } from "./time.js";
import type { EventInput, HandoverRequest } from "./types.js";

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function validateRequest(body: unknown): HandoverRequest {
  if (!isObject(body)) throw new InputError(["body must be a JSON object"]);
  const errors: string[] = [];

  const hotel = body.hotel;
  if (!isObject(hotel)) errors.push("hotel must be an object");
  else {
    for (const key of ["id", "name", "timezone"]) {
      if (typeof hotel[key] !== "string" || !hotel[key]) errors.push(`hotel.${key} must be a non-empty string`);
    }
    if (typeof hotel.timezone === "string" && parseOffset(hotel.timezone) === null) {
      errors.push('hotel.timezone must be a UTC offset such as "+08:00"');
    }
  }

  if (typeof body.proseText !== "string") errors.push("proseText must be a string");
  if (typeof body.morningDate !== "string" || !isIsoDate(body.morningDate)) {
    errors.push("morningDate must be a real date in YYYY-MM-DD form");
  }

  if (!Array.isArray(body.events)) errors.push("events must be an array");
  else {
    body.events.forEach((e: unknown, i) => {
      if (!isObject(e)) return void errors.push(`events[${i}] must be an object`);
      for (const key of ["id", "type", "status"]) {
        if (typeof e[key] !== "string" || !e[key]) errors.push(`events[${i}].${key} must be a non-empty string`);
      }
      // An empty description is a real-world gap: accepted here, flagged in the handover.
      if (typeof e.description !== "string") errors.push(`events[${i}].description must be a string`);
      for (const key of ["room", "guest"]) {
        if (e[key] != null && typeof e[key] !== "string") errors.push(`events[${i}].${key} must be a string or null`);
      }
      if (typeof e.timestamp !== "string" || parseTimestamp(e.timestamp) === null) {
        errors.push(`events[${i}].timestamp must be a valid ISO 8601 timestamp with a UTC offset`);
      }
    });
  }

  if (errors.length) throw new InputError(errors.slice(0, 20));
  const h = hotel as Record<string, string>;
  return {
    hotel: { id: h.id!, name: h.name!, timezone: h.timezone! },
    events: body.events as EventInput[],
    proseText: body.proseText as string,
    morningDate: body.morningDate as string,
  };
}

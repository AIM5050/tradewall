import { createServerFn } from "@tanstack/react-start";
import { dhanRequest, type DhanInput } from "./dhan-core";

export const dhanCall = createServerFn({ method: "POST" })
  .inputValidator((i: DhanInput) => {
    if (!i || typeof i.action !== "string") throw new Error("Bad request");
    if (i.action !== "scrip" && (!i.clientId || !i.token)) throw new Error("Missing Dhan Client ID or Access Token");
    return i;
  })
  .handler(async ({ data }) => dhanRequest(data));

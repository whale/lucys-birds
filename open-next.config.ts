import { defineCloudflareConfig } from "@opennextjs/cloudflare";
import remembered from "./cloudflare/remembered";

export default {
  ...defineCloudflareConfig({ incrementalCache: remembered }),
  buildCommand: "node_modules/.bin/next build",
};

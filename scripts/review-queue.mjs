import { readFileSync } from "node:fs";
import { registrationSoldOutSource } from "../src/lib/registration-sold-out.mjs";
import {
  confirmedOpenEntryTypes,
  registrationClosingTime,
  registrationFormOmissionSource,
} from "../src/lib/registration-availability.mjs";
import {
  confirmedGroupSoldOut,
  confirmedSoldOut,
  isLinkOnly,
  endedPartnerRegistration,
} from "./content-management/registration-sources.mjs";
const records = JSON.parse(
  readFileSync(new URL("../src/data/catalog.json", import.meta.url), "utf8"),
);
const arg = process.argv.indexOf("--as-of");
const now = arg >= 0 ? new Date(process.argv[arg + 1]) : new Date();
if (!Number.isFinite(now.getTime()))
  throw new Error("Use --as-of with a valid timestamp including timezone.");
const queue = [];
const current = now.getTime();
const today = new Date(current + 8 * 3600000).toISOString().slice(0, 10);
for (const race of records) {
  if (race.publication !== "published" || race.status !== "scheduled") continue;
  const soldOut = confirmedSoldOut(race, current);
  const openTypes = confirmedOpenEntryTypes(race, current);
  for (const group of race.groups) {
    if ((group.endDate ?? group.date) < today) continue;
    const groupSoldOut = soldOut ?? confirmedGroupSoldOut(race, group, current);
    for (const channel of group.channels) {
      const reasons = [];
      if (isLinkOnly(channel)) {
        if (!endedPartnerRegistration(race, channel, current) && !channel.registrationUrl)
          queue.push({
            race: race.name,
            group: group.name,
            channel: channel.name,
            reasons: ["欠當屆官方或指定夥伴連結"],
            officialUrl: race.sourceUrl,
          });
        continue;
      }
      if (groupSoldOut || registrationSoldOutSource(race, channel, current)) continue;
      const deadline = registrationClosingTime(channel);
      if (
        deadline > current &&
        channel.status === "unknown" &&
        !openTypes.has(channel.type) &&
        !registrationFormOmissionSource(race, channel, current)
      )
        reasons.push("報名狀態仍待確認");
      if (channel.price === null) reasons.push("費用未核實");
      if (group.region === null || (group.region === undefined && race.region === null))
        reasons.push("組別起點地區未核實");
      if (reasons.length)
        queue.push({
          race: race.name,
          group: group.name,
          channel: channel.name,
          reasons,
          officialUrl: channel.registrationUrl ?? race.sourceUrl,
        });
    }
  }
}
console.log(JSON.stringify({ generatedAt: now.toISOString(), items: queue }, null, 2));
